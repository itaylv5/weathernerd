const fs=require('fs'),z=require('zlib');
let c=require('all-the-cities');console.log(c.length,JSON.stringify(c[0]));
c=c.filter(x=>x.population>=1000&&!/^PPLX$/.test(x.featureCode||'')).sort((a,b)=>b.population-a.population);
const s=c.map(x=>[x.name.replace(/[|\n]/g,' '),Math.round(x.loc.coordinates[1]*1000),Math.round(x.loc.coordinates[0]*1000),x.country,x.population].join('|')).join('\n');
const g=z.gzipSync(s,{level:9});fs.writeFileSync('cities.gz',g);console.log(c.length,s.length,g.length);
