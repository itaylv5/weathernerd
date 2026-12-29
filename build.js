const fs=require('fs');require('esbuild').buildSync({entryPoints:['src/main.js'],bundle:true,minify:true,format:'iife',outfile:'out.js',target:'es2022',define:{VERSION:JSON.stringify(require('./package.json').version)},loader:{'.json':'json'}});
const b=f=>fs.readFileSync(f).toString('base64'),I='node_modules/three-globe/example/img/';
const R={DAY:b('assets/earth-day.jpg'),NIGHT:b(I+'earth-night.jpg'),CITIES:b('cities.gz'),PEAKS:b('assets/peaks.gz'),JS:fs.readFileSync('out.js','utf8').replace(/<\/script/gi,'<\\/script')};
const page=r=>fs.readFileSync('src/page.html','utf8').replace(/@@(\w+)@@/g,(_,k)=>r[k]);
// 1. one file that works by double-clicking it  2. the website, where the mountain peaks load only when needed
const h=page(R);fs.writeFileSync('weathernerd.html',h);console.log((h.length/1e6).toFixed(1)+' MB, single file');
const w=page({...R,PEAKS:''});fs.mkdirSync('_site',{recursive:true});fs.writeFileSync('_site/index.html',w);fs.copyFileSync('assets/peaks.gz','_site/peaks.bin');fs.writeFileSync('_site/version.txt',require('./package.json').version);console.log((w.length/1e6).toFixed(1)+' MB, website');
