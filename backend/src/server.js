const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const FRONTEND = path.join(ROOT, 'frontend');
const PY_TRACE = path.join(ROOT, 'backend', 'python', 'trace_runner.py');
const PORT = Number(process.env.PORT || 4173);
const MAX_BODY = 1024 * 1024;

function send(res, status, data, type='application/json; charset=utf-8') {
  res.writeHead(status, {'Content-Type': type, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store'});
  res.end(type.startsWith('application/json') ? JSON.stringify(data) : data);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk; if (body.length > MAX_BODY) reject(new Error('Request too large (1 MB maximum).')); });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { reject(new Error('Invalid JSON request.')); } });
    req.on('error', reject);
  });
}
function runProcess(command, args, options={}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {cwd: options.cwd, env: {...process.env, PATH: process.env.PATH}, stdio: ['pipe','pipe','pipe']});
    let stdout='', stderr='', timedOut=false;
    const timer = setTimeout(() => { timedOut=true; child.kill('SIGKILL'); }, options.timeout || 5000);
    child.stdout.on('data', d => { stdout += d.toString(); if (stdout.length > 200000) child.kill('SIGKILL'); });
    child.stderr.on('data', d => { stderr += d.toString(); if (stderr.length > 200000) child.kill('SIGKILL'); });
    child.on('error', err => { clearTimeout(timer); resolve({code:-1, stdout, stderr: stderr + err.message, timedOut}); });
    child.on('close', code => { clearTimeout(timer); resolve({code, stdout, stderr, timedOut}); });
    child.stdin.end(options.input || '');
  });
}
async function executePython(code, input) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bytelens-py-'));
  const file = path.join(dir, 'main.py');
  try {
    fs.writeFileSync(file, code, 'utf8');
    const result = await runProcess('python3', [PY_TRACE, file], {cwd: dir, input, timeout: 6000});
    if (result.timedOut) return {ok:false, error:'Execution timed out (6 seconds).', output:result.stdout, events:[], language:'python'};
    try { return JSON.parse(result.stdout.trim().split('\n').pop()); }
    catch { return {ok:false, error:'Python tracer failed.', details:result.stderr || result.stdout, events:[], language:'python'}; }
  } finally { fs.rmSync(dir, {recursive:true, force:true}); }
}
async function executeCpp(code, input) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bytelens-cpp-'));
  const file = path.join(dir, 'main.cpp'), binary = path.join(dir, 'program');
  try {
    fs.writeFileSync(file, code, 'utf8');
    const compile = await runProcess('g++', ['-std=c++17','-O0','-g',file,'-o',binary], {cwd:dir, timeout:12000});
    if (compile.timedOut) return {ok:false, error:'Compilation timed out.', compileOutput:compile.stderr, events:[], language:'cpp'};
    if (compile.code !== 0) return {ok:false, error:'Compilation failed.', compileOutput:compile.stderr, events:[], language:'cpp', pipeline:['Source received','C++ compilation failed']};
    const run = await runProcess(binary, [], {cwd:dir, input, timeout:5000});
    return {ok:run.code===0, output:run.stdout, error:run.timedOut?'Execution timed out (5 seconds).':(run.code===0?null:`Program exited with code ${run.code}.`),
      runtimeError:run.stderr, events:[], traceAvailable:false, language:'cpp', compileOutput:compile.stderr,
      pipeline:['Source received','C++17 compilation (g++)','Native executable generated','Program executed'],
      traceNote:'C++ execution works. Fine-grained line tracing requires a debugger/instrumentation adapter; it is not fabricated in this MVP.'};
  } finally { fs.rmSync(dir, {recursive:true, force:true}); }
}


function cppTokens(source) {
  const pattern = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:[A-Za-z_]\w*)|(?:\d+(?:\.\d+)?)|(?:==|!=|<=|>=|\+\+|--|&&|\|\||<<|>>|->|::|[+\-*\/%=<>!&|^~])|[{}()[\];,.?:]/g;
  const keywords = new Set(['alignas','auto','bool','break','case','char','class','const','continue','default','delete','do','double','else','enum','explicit','extern','false','float','for','if','inline','int','long','namespace','new','nullptr','private','protected','public','return','short','signed','sizeof','static','std','struct','switch','template','this','throw','true','try','typedef','typename','union','unsigned','using','virtual','void','volatile','while']);
  const out=[]; let m;
  while ((m=pattern.exec(source))!==null) {
    const value=m[0], before=source.slice(0,m.index), line=before.split('\n').length;
    let kind='operator';
    if (/^\/\//.test(value)||/^\/\*/.test(value)) kind='comment';
    else if (/^["']/.test(value)) kind='string';
    else if (/^\d/.test(value)) kind='number';
    else if (/^[A-Za-z_]/.test(value)) kind=keywords.has(value)?'keyword':'identifier';
    else if (/^[{}()[\];,.?:]$/.test(value)) kind='delimiter';
    out.push({value,kind,line});
  }
  return out;
}
function readIfExists(file) { try { return fs.readFileSync(file,'utf8'); } catch { return ''; } }
async function compilerDNA(body) {
  const language=String(body.language||'cpp').toLowerCase();
  const code=String(body.code||'');
  if (!code.trim()) return {ok:false,error:'Write some source code first.'};
  if (code.length>100000) return {ok:false,error:'Source code exceeds 100 KB.'};
  if (language==='python'||language==='py') {
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bytelens-dna-py-'));
    const file=path.join(dir,'main.py');
    try {
      fs.writeFileSync(file,code,'utf8');
      const script=String.raw`import ast, dis, io, json, symtable, tokenize, traceback
src=open(${JSON.stringify(file)},encoding='utf-8').read()
result={'ok':True,'language':'python','stages':[]}
def ast_to_json(node):
    if isinstance(node,ast.AST):
        return {'type':type(node).__name__,'line':getattr(node,'lineno',None),'children':{f:ast_to_json(getattr(node,f)) for f in node._fields}}
    if isinstance(node,list): return [ast_to_json(x) for x in node]
    if isinstance(node,(str,int,float,bool)) or node is None: return node
    return str(node)
try:
    toks=[]
    for t in tokenize.generate_tokens(io.StringIO(src).readline):
        if t.type not in (tokenize.ENCODING, tokenize.ENDMARKER, tokenize.NL, tokenize.NEWLINE, tokenize.INDENT, tokenize.DEDENT):
            toks.append({'value':t.string,'kind':tokenize.tok_name.get(t.type,'TOKEN').lower(),'line':t.start[0], 'column':t.start[1]})
    result['tokens']=toks
    result['stages'].append({'id':'lexical','name':'Lexical analysis','status':'complete','summary':str(len(toks))+' tokens generated','detail':'Python tokenizer split the source into names, keywords, literals and operators.'})
    tree=ast.parse(src,filename='main.py')
    result['ast']=ast.dump(tree,indent=2)
    result['astTree']=ast_to_json(tree)
    result['stages'].append({'id':'syntax','name':'Syntax analysis','status':'complete','summary':'AST generated','detail':'The Python parser accepted the source and produced an Abstract Syntax Tree.'})
    table=symtable.symtable(src,'main.py','exec')
    symbols=[]
    def walk(t,scope='module'):
        for s in t.get_symbols():
            symbols.append({'name':s.get_name(),'scope':scope,'assigned':s.is_assigned(),'referenced':s.is_referenced(),'parameter':s.is_parameter(),'global':s.is_global()})
        for c in t.get_children(): walk(c,c.get_name())
    walk(table)
    result['symbols']=symbols
    result['stages'].append({'id':'semantic','name':'Semantic / symbol analysis','status':'complete','summary':str(len(symbols))+' symbols inspected','detail':'Symbol-table information is reported from CPython. Python is dynamically typed, so this is not a static type checker.'})
    compiled=compile(src,'main.py','exec')
    stream=io.StringIO()
    dis.dis(compiled,file=stream)
    result['ir']=stream.getvalue()
    result['stages'].append({'id':'ir','name':'Bytecode generation','status':'complete','summary':'CPython bytecode generated','detail':'Python uses bytecode rather than a conventional native-code compiler IR.'})
    result['optimized']=result['ir']
    result['stages'].append({'id':'optimization','name':'Optimization / bytecode inspection','status':'partial','summary':'Interpreter bytecode shown','detail':'CPython performs implementation-specific optimizations; this view does not claim a separate optimizer pass.'})
    result['target']=result['ir']
    result['stages'].append({'id':'codegen','name':'Execution representation','status':'complete','summary':'CPython code object ready','detail':'The code object is ready for the CPython virtual machine.'})
except SyntaxError as e:
    result.update({'ok':False,'error':f'{e.msg} (line {e.lineno}, column {e.offset})','diagnostic':{'message':e.msg,'line':e.lineno,'column':e.offset}})
except Exception as e:
    result.update({'ok':False,'error':str(e)})
print(json.dumps(result))
`;
      const scriptFile=path.join(dir,'dna.py'); fs.writeFileSync(scriptFile,script,'utf8');
      const r=await runProcess('python3',[scriptFile],{cwd:dir,timeout:8000});
      try { return JSON.parse(r.stdout.trim().split('\n').pop()); }
      catch { return {ok:false,error:'Python Compiler DNA analysis failed.',details:r.stderr||r.stdout}; }
    } finally { fs.rmSync(dir,{recursive:true,force:true}); }
  }
  if (!['cpp','c++','c'].includes(language)) return {ok:false,error:'Compiler DNA currently supports C/C++ and Python. Other language frontends are planned.'};
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bytelens-dna-cpp-'));
  const file=path.join(dir,'main.cpp');
  try {
    fs.writeFileSync(file,code,'utf8');
    const tokens=cppTokens(code);
    const syntax=await runProcess('g++',['-std=c++17','-fsyntax-only','-Wall','-Wextra',file],{cwd:dir,timeout:12000});
    const diagnostics=(syntax.stderr||'').trim();
    const stages=[
      {id:'lexical',name:'Lexical analysis',status:'complete',summary:`${tokens.length} tokens identified`,detail:'ByteLens token scanner identifies C++ keywords, identifiers, literals, operators, delimiters and comments. Token boundaries are a learning view; the compiler remains authoritative.'},
      {id:'syntax',name:'Syntax analysis',status:syntax.code===0?'complete':'failed',summary:syntax.code===0?'Compiler accepted syntax':'Syntax diagnostics reported',detail:syntax.code===0?'G++ accepted the source during syntax-only compilation.':'G++ rejected the source. See the diagnostic panel for exact compiler messages.'},
      {id:'semantic',name:'Semantic analysis',status:syntax.code===0?'complete':'blocked',summary:syntax.code===0?'Type and declaration checks passed':'Blocked by compilation diagnostics',detail:'G++ performs name lookup, type checking, overload resolution and other semantic checks during compilation.'}
    ];
    if (syntax.code!==0) return {ok:false,language:'cpp',tokens,stages,diagnostics,error:'C++ syntax or semantic analysis failed.'};
    const astRun=await runProcess('g++',['-std=c++17','-fdump-lang-raw','-c',file,'-o',path.join(dir,'ast.o')],{cwd:dir,timeout:15000});
    const astFile=fs.readdirSync(dir).find(n=>n.endsWith('.raw'));
    const astRaw=astFile?readIfExists(path.join(dir,astFile)):'';
    const ast=astRaw.slice(0,60000);
    const astTruncated=astRaw.length>ast.length;
    stages.push({id:'ast',name:'Syntax tree / frontend representation',status:ast?'complete':'partial',summary:ast?'GCC raw frontend tree generated':'GCC AST dump unavailable',detail:'GCC raw frontend tree dump exposes compiler-internal C++ declaration and expression nodes. It is a compiler-specific representation, not a standardized AST schema.'});
    const compile=await runProcess('g++',['-std=c++17','-O0','-fdump-tree-gimple','-c',file,'-o',path.join(dir,'main.o')],{cwd:dir,timeout:15000});
    const gimpleFile=fs.readdirSync(dir).find(n=>n.includes('gimple'));
    const gimple=gimpleFile?readIfExists(path.join(dir,gimpleFile)):'';
    stages.push({id:'ir',name:'Intermediate representation',status:gimple?'complete':'partial',summary:gimple?'GIMPLE generated by GCC':'GIMPLE dump unavailable',detail:'GIMPLE is GCC’s low-level intermediate representation. It is compiler-generated, not a hand-written approximation.'});
    const opt=await runProcess('g++',['-std=c++17','-O2','-fdump-tree-optimized','-c',file,'-o',path.join(dir,'optimized.o')],{cwd:dir,timeout:15000});
    const optFile=fs.readdirSync(dir).find(n=>n.includes('optimized'));
    const optimized=optFile?readIfExists(path.join(dir,optFile)):'';
    stages.push({id:'optimization',name:'Code optimization',status:optimized?'complete':'partial',summary:optimized?'GCC optimized tree generated':'Optimization dump unavailable',detail:'GCC -O2 optimization output is shown. Exact transformations depend on the source, compiler version and target.'});
    const asm=await runProcess('g++',['-std=c++17','-O0','-S','-masm=intel',file,'-o',path.join(dir,'main.s')],{cwd:dir,timeout:15000});
    const assembly=readIfExists(path.join(dir,'main.s'));
    stages.push({id:'codegen',name:'Target code generation',status:assembly?'complete':'failed',summary:assembly?'Assembly generated':'Assembly generation failed',detail:'GCC emitted target assembly for the current machine architecture.'});
    const link=await runProcess('g++',['-std=c++17','-O0',file,'-o',path.join(dir,'program')],{cwd:dir,timeout:15000});
    stages.push({id:'link',name:'Linking',status:link.code===0?'complete':'failed',summary:link.code===0?'Executable linked':'Linking failed',detail:'The compiler driver invoked the linker to produce a native executable.'});
    return {ok:link.code===0,language:'cpp',tokens,stages,diagnostics,ir:gimple||'GIMPLE output was not produced by this GCC build.',optimized:optimized||'Optimized tree output was not produced.',assembly,linkOutput:link.stderr||'',ast,astTruncated,astNote:astTruncated?'GCC raw frontend tree dump (first 60 KB shown to keep the view responsive). This is compiler-specific internal tree output, not standardized AST JSON.':'GCC raw frontend tree dump. This is compiler-specific internal tree output rather than a standardized AST JSON format.'};
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
}

const server = http.createServer(async (req,res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type'}); return res.end(); }
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method==='GET' && url.pathname==='/api/health') return send(res,200,{ok:true,name:'ByteLens API',version:'0.1.0',languages:['cpp','python']});
  if (req.method==='GET' && url.pathname==='/api/languages') return send(res,200,[
    {id:'cpp',name:'C++',available:true,mode:'compile-and-run',tracing:false},
    {id:'python',name:'Python',available:true,mode:'trace-and-run',tracing:true},
    {id:'java',name:'Java',available:false,mode:'planned'},
    {id:'javascript',name:'JavaScript',available:false,mode:'planned'},
    {id:'c',name:'C',available:false,mode:'planned'},
    {id:'go',name:'Go',available:false,mode:'planned'}
  ]);
  if (req.method==='POST' && url.pathname==='/api/compiler-dna') {
    try { const body=await readBody(req); const result=await compilerDNA(body); return send(res,200,result); }
    catch(err) { return send(res,500,{ok:false,error:err.message||'Compiler DNA analysis failed.'}); }
  }
  if (req.method==='POST' && url.pathname==='/api/execute') {
    try {
      const body=await readBody(req); const code=String(body.code || ''); const language=String(body.language || 'python').toLowerCase(); const input=String(body.input || '');
      if (!code.trim()) return send(res,400,{ok:false,error:'Write some code before running.'});
      if (code.length>100000) return send(res,413,{ok:false,error:'Source code exceeds 100 KB.'});
      let result;
      if (language==='python' || language==='py') result=await executePython(code,input);
      else if (language==='cpp' || language==='c++') result=await executeCpp(code,input);
      else return send(res,400,{ok:false,error:`${language} is not enabled yet. Currently available: C++ and Python.`});
      result.executionId=crypto.randomUUID();
      return send(res,200,result);
    } catch(err) { return send(res,500,{ok:false,error:err.message || 'Server error'}); }
  }
  if (req.method==='GET') {
    const relative=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname.slice(1));
    const target=path.resolve(FRONTEND,relative);
    if (!target.startsWith(FRONTEND + path.sep) && target!==path.join(FRONTEND,'index.html')) return send(res,403,'Forbidden','text/plain');
    fs.readFile(target,(err,data)=>{ if(err)return send(res,404,'Not found','text/plain'); const ext=path.extname(target); const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml'}; send(res,200,data,types[ext]||'application/octet-stream'); });
    return;
  }
  send(res,404,{error:'Route not found'});
});
server.listen(PORT,()=>console.log(`ByteLens running at http://localhost:${PORT}`));
