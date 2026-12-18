// Build an offline English-to-Chinese inference runtime outside the project.
// Run from Linux x64 with Node 24. The app never downloads models at runtime.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';

const root=path.resolve(process.env.PL_TOOLS||path.join(os.homedir(),'.cache','insight-build-v1'),'mt-work');
const dest=path.join(root,'resources');
fs.mkdirSync(dest,{recursive:true});
const mod=file=>path.join(root,'node_modules',file);
const require=createRequire(path.join(root,'package.json'));
const version=pkg=>{try{return require(mod(pkg+'/package.json')).version;}catch{return null;}};
if(version('@huggingface/transformers')!=='3.8.1'||version('onnxruntime-node')!=='1.21.0'){
  execFileSync('npm',['install','--prefix',root,'--ignore-scripts','--no-fund','--no-audit','--no-save',
    '@huggingface/transformers@3.8.1','onnxruntime-node@1.21.0'],{stdio:'inherit'});
}
const revision='046f55aec303cdee3e0318604406d4df20f1e8ea';
const modelUrl='https://huggingface.co/Xenova/opus-mt-en-zh/resolve/'+revision+'/';
const hashes={
  'config.json':'4727d1229a04f95bf6f39abf949d8080615433d99d6ebd85f81c09edd247d5fa',
  'generation_config.json':'b743baabb7da4c1a2f19fe558bd6b4c0c7c3b0762fcb5ca7a48fe5a2c2219803',
  'tokenizer.json':'d0c7da27056e8f42adce9e76d8e792e5daa64e15f5acd2e7aabf0121877dd4c1',
  'tokenizer_config.json':'a914596e6bff113a8428d4793b586da87cd0b95697a0e72aba90cc1d95858481',
  'onnx/decoder_model_merged_quantized.onnx':'023be4f841f4c47cd65fffcbaa81c0d99d7f7e0138f7ba0e03fa220a4e688aff',
  'onnx/encoder_model_quantized.onnx':'d3b7912bf6a9bd27e4c074c2df91d4ff3d5b4bc5f7f6c8d7cc9c805c98fbafee'
};
const check=(file,hash)=>fs.existsSync(file)&&createHash('sha256').update(fs.readFileSync(file)).digest('hex')===hash;
function obtain(url,file,sha){
  if(check(file,sha))return;
  fs.mkdirSync(path.dirname(file),{recursive:true});
  execFileSync('curl',['-fsSL','--retry','4','--output',file+'.part',url],{stdio:'inherit'});
  if(!check(file+'.part',sha))throw Error('Invalid checksum: '+file);
  fs.renameSync(file+'.part',file);
}
for(const [name,sha] of Object.entries(hashes))obtain(modelUrl+name,path.join(dest,'model',name),sha);
const upstream='https://raw.githubusercontent.com/microsoft/onnxruntime/v1.21.0/';
obtain(upstream+'LICENSE',path.join(root,'ort-license'),'2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c');
obtain(upstream+'ThirdPartyNotices.txt',path.join(root,'ort-notices'),'8c06e8cff286a4a117b3b246a4c7da68428a144af757823db50e3d6520941ec6');

await build({
  entryPoints:[mod('@huggingface/transformers/dist/transformers.node.min.cjs')],
  outfile:path.join(dest,'engine.cjs'),platform:'node',target:'node24',format:'cjs',bundle:true,
  plugins:[{name:'translation-only',setup(b){
    // Image processing is never used by this text-only pipeline.
    b.onResolve({filter:/^sharp$/},()=>({path:'sharp',namespace:'no-image'}));
    b.onLoad({filter:/.*/,namespace:'no-image'},()=>({contents:'module.exports={};'}));
    b.onLoad({filter:/onnxruntime-node[/\\]dist[/\\]binding\.js$/},({path:file})=>{
      const src=fs.readFileSync(file,'utf8');
      const code=src.replace(/require\([^\n]*onnxruntime_binding\.node.\)/,
        'require(require("node:path").join(__dirname,process.platform,"onnxruntime_binding.node"))');
      if(src===code)throw Error('Unexpected ONNX binding');
      return {contents:code};
    });
  }}]
});
for(const [platform,lib] of [['linux','libonnxruntime.so.1'],['win32','onnxruntime.dll']]){
  fs.mkdirSync(path.join(dest,platform),{recursive:true});
  for(const name of ['onnxruntime_binding.node',lib]){
    const from=mod('onnxruntime-node/bin/napi-v3/'+platform+'/x64/'+name),to=path.join(dest,platform,name);
    // Never truncate a native binary that another development process has mapped.
    if(check(to,createHash('sha256').update(fs.readFileSync(from)).digest('hex')))continue;
    const staged=to+'.'+process.pid+'.tmp';
    fs.copyFileSync(from,staged);
    fs.renameSync(staged,to);
  }
}
const read=file=>fs.readFileSync(file,'utf8');
fs.writeFileSync(path.join(dest,'NOTICES.txt'),[
  'Helsinki-NLP/opus-mt-en-zh, OPUS-MT, University of Helsinki (Apache-2.0).',
  'https://huggingface.co/Helsinki-NLP/opus-mt-en-zh',
  'Quantized ONNX conversion by Xenova. https://huggingface.co/Xenova/opus-mt-en-zh/tree/'+revision,
  'Transformers.js 3.8.1 by Hugging Face (Apache-2.0). Bundled for text inference without image processing.',
  read(mod('@huggingface/transformers/LICENSE')),
  '@huggingface/jinja',read(mod('@huggingface/jinja/LICENSE')),
  'ONNX Runtime, onnxruntime-node and onnxruntime-common 1.21.0. Adjusted native library search path.',
  read(path.join(root,'ort-license')),read(path.join(root,'ort-notices'))
].join('\n\n'));
console.log('Offline translation resources ready:',dest);
