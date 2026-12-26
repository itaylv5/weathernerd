const fs=require('fs');require('esbuild').buildSync({entryPoints:['src/main.js'],bundle:true,minify:true,format:'iife',outfile:'out.js',target:'es2022',loader:{'.json':'json'}});
const b=f=>fs.readFileSync(f).toString('base64'),I='node_modules/three-globe/example/img/';
const R={DAY:b(I+'earth-blue-marble.jpg'),NIGHT:b(I+'earth-night.jpg'),CITIES:b('cities.gz'),JS:fs.readFileSync('out.js','utf8').replace(/<\/script/gi,'<\\/script')};
const h=fs.readFileSync('src/page.html','utf8').replace(/@@(\w+)@@/g,(_,k)=>R[k]);fs.writeFileSync('weathernerd.html',h);console.log((h.length/1e6).toFixed(1)+' MB');
