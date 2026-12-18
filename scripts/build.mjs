import {build} from 'esbuild';
import {mkdir,cp,copyFile,rm} from 'node:fs/promises';
import sharp from 'sharp';
import pngToIco from 'png-to-ico';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
process.chdir(path.join(path.dirname(fileURLToPath(import.meta.url)),'..'));
await rm('dist',{recursive:true,force:true});
await mkdir('dist',{recursive:true});
await Promise.all([['ui/index.html','index.html'],['assets/logo.svg','logo.svg'],['node_modules/pdfjs-dist/build/pdf.worker.min.mjs','pdf.worker.mjs']].map(([src,to])=>copyFile(src,'dist/'+to)));
await Promise.all(['cmaps','standard_fonts','wasm'].map(dir=>cp('node_modules/pdfjs-dist/'+dir,'dist/'+dir,{recursive:true})));
await sharp('assets/logo.svg').resize(512).png().toFile('dist/app.png');
const layers=await Promise.all([16,24,32,48,64,128,256].map(n=>sharp('assets/logo.svg').resize(n).png().toBuffer()));
await writeFile('dist/app.ico',await pngToIco(layers));
await build({
  entryPoints:{app:'ui/app.jsx'},bundle:true,format:'esm',platform:'browser',target:['chrome140'],jsx:'automatic',
  outdir:'dist',splitting:true,assetNames:'fonts/[name]-[hash]',chunkNames:'chunks/[name]-[hash]',
  loader:{'.woff2':'file','.woff':'file','.ttf':'file','.svg':'dataurl','.png':'dataurl'},
  minify:true,legalComments:'external',define:{'process.env.NODE_ENV':'"production"'},logLevel:'info'
});
