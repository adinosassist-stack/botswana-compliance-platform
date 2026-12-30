import fs from "node:fs";
const pkg=JSON.parse(fs.readFileSync(new URL("../package.json",import.meta.url),"utf8"));
let checks=0;const ok=(v,m)=>{checks++;if(!v)throw new Error(`FAIL ${checks}: ${m}`)};
const exact=/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
ok(pkg.packageManager==="npm@10.9.8","package manager must be pinned");
for(const [name,version] of Object.entries(pkg.dependencies||{}))ok(exact.test(String(version)),`runtime dependency ${name} must use an exact version`);
ok(pkg.devDependencies?.wrangler==="4.177.0","Wrangler CLI must be pinned to the reviewed release");
ok(pkg.overrides?.["@aws-sdk/token-providers"]==="3.1195.0","AWS token providers must use the reviewed exact override");
ok(pkg.overrides?.["@aws-sdk/middleware-sdk-s3"]==="3.972.98","AWS S3 middleware must use the reviewed exact override");
ok(pkg.overrides?.["@smithy/credential-provider-imds"]==="4.6.0","Smithy IMDS must retain the reviewed runtime version");
ok(pkg.overrides?.["@smithy/node-http-handler"]==="4.14.2","Smithy HTTP handler must retain the reviewed runtime version");
ok(pkg.overrides?.miniflare?.ws==="8.23.2","Miniflare WebSocket dependency must use the reviewed security patch");
const lock=JSON.parse(fs.readFileSync(new URL("../package-lock.json",import.meta.url),"utf8"));
const tokenProviders=Object.entries(lock.packages||{}).filter(([name])=>name.endsWith("node_modules/@aws-sdk/token-providers"));
ok(tokenProviders.length>0&&tokenProviders.every(([,row])=>row.version==="3.1195.0"),"every locked AWS token provider must match the reviewed override");
const middlewareS3=Object.entries(lock.packages||{}).filter(([name])=>name.endsWith("node_modules/@aws-sdk/middleware-sdk-s3"));
ok(middlewareS3.length>0&&middlewareS3.every(([,row])=>row.version==="3.972.98"),"every locked AWS S3 middleware must match the reviewed override");
for(const [name,version] of [["@smithy/credential-provider-imds","4.6.0"],["@smithy/node-http-handler","4.14.2"]]){
 const rows=Object.entries(lock.packages||{}).filter(([path])=>path.endsWith("node_modules/"+name));
 ok(rows.length>0&&rows.every(([,row])=>row.version===version),`every locked ${name} must match the reviewed runtime version`);
}
const sockets=Object.entries(lock.packages||{}).filter(([path])=>path.endsWith("node_modules/ws"));
ok(sockets.length>0&&sockets.every(([,row])=>row.version==="8.23.2"&&row.dev===true),"locked WebSocket security patch must remain development-only");
const worker=fs.readFileSync(new URL("../cloudflare/src/worker.js",import.meta.url),"utf8");
const imports=[...worker.matchAll(/(?:^|\n)import\s+(?:[^"']+?\s+from\s+)?["']([^"']+)["']/g)].map(m=>m[1]);
ok(imports.every(spec=>spec.startsWith("./")||spec.startsWith("../")),"primary Cloudflare Worker must not depend on unlocked npm runtime imports");
const deploy=fs.readFileSync(new URL("../cloudflare/deploy-free.sh",import.meta.url),"utf8");
ok(deploy.includes('WRANGLER_VERSION="4.177.0"')&&deploy.includes('wrangler@${WRANGLER_VERSION}'),"deploy runbook must invoke the pinned Wrangler CLI");
console.log(`Dependency policy: ${checks}/${checks} PASS`);
