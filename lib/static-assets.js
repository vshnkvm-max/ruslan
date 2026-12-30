import { readFileSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import { gzipSync } from 'node:zlib';
import { digest } from './auth.js';
import { acceptsGzip } from './http-response.js';

export function createStaticAssets(root) {
  const routes={'/photo-centering.js':'photo-centering.js','/miniapp/background.svg':'miniapp/background.svg','/miniapp/important.svg':'miniapp/important.svg','/miniapp/referral.svg':'miniapp/referral.svg','/miniapp/referral.jpg':'miniapp/referral.jpg','/miniapp/reviews.svg':'miniapp/reviews.svg',
    '/checkout-address.js':'checkout-address.js','/checkout-payment.js':'checkout-payment.js','/checkout-delivery.js':'checkout-delivery.js','/review-photo.js':'review-photo.js','/review-photo.css':'review-photo.css','/document-dates.js':'document-dates.js','/checkout-loyalty.js':'checkout-loyalty.js','/miniapp/novosibirsk-addresses.json':'miniapp/novosibirsk-addresses.json',
    '/miniapp/metro-red.jpg':'miniapp/metro-red.jpg','/miniapp/metro-green.jpg':'miniapp/metro-green.jpg',
    '/miniapp':'miniapp.html','/miniapp/':'miniapp.html','/miniapp.js':'miniapp.js','/miniapp.css':'miniapp.css','/':'index.html','/app.js':'app.js','/styles.css':'styles.css','/favicon.svg':'favicon.svg',
    '/admin.webmanifest':'admin.webmanifest','/order-push-worker.js':'order-push-worker.js','/admin-icon-192.png':'admin-icon-192.png','/admin-icon-512.png':'admin-icon-512.png',
    '/admin-miniapp':'index.html','/admin-miniapp/':'index.html',
    '/admin-miniapp/compact':'admin-miniapp.html','/admin-miniapp/compact/':'admin-miniapp.html','/admin-miniapp.js':'admin-miniapp.js',
    '/admin-miniapp-session.js':'admin-miniapp-session.js',
    '/admin-miniapp.css':'admin-miniapp.css','/admin-report.js':'admin-report.js','/admin-report-view.js':'admin-report-view.js',
    '/admin-document-sheet.js':'admin-document-sheet.js','/admin-quantity-sheet.js':'admin-quantity-sheet.js',
    '/variant-bulk.js':'variant-bulk.js','/variant-bulk.css':'variant-bulk.css',
    '/admin-catalog-view.js':'admin-catalog-view.js'};
  const types={'.json':'application/json; charset=utf-8','.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.jpg':'image/jpeg','.png':'image/png','.webmanifest':'application/manifest+json'};
  const sources=new Map([...new Set(Object.values(routes))].map(file=>[file,readFileSync(resolve(root,'public',file))]));
  const files=new Map();
  for(const file of new Set(Object.values(routes))) {
    const html=extname(file)==='.html';
    const raw=html?Buffer.from(sources.get(file).toString().replace(/\b(src|href)="(\/[^"?]+\.(?:js|css))"/g,(attribute,name,path)=>{
      const source=sources.get(routes[path]);return source?`${name}="${path}?v=${digest(source).slice(0,16)}"`:attribute;
    })):sources.get(file);
    const compressed=gzipSync(raw);
    files.set(file,{html,type:types[extname(file)],raw:{body:raw,etag:`"${digest(raw)}"`},gzip:compressed.length<raw.length?{body:compressed,etag:`"${digest(compressed)}"`}:null});
  }
  return function serve(req,res,path) {
    const asset=files.get(routes[path]);if(!asset)return false;
    const gzip=Boolean(asset.gzip&&acceptsGzip(req));
    const selected=gzip?asset.gzip:asset.raw;
    res.setHeader('Content-Type',asset.type);
    res.setHeader('Cache-Control',asset.html?'no-store':'no-cache');
    res.setHeader('Vary','Accept-Encoding');
    res.setHeader('ETag',selected.etag);
    if(gzip)res.setHeader('Content-Encoding','gzip');
    const matches=String(req.headers['if-none-match']||'').split(',').map(tag=>tag.trim().replace(/^W\//,''));
    if(matches.includes(selected.etag)||matches.includes('*')){res.writeHead(304);res.end();return true;}
    res.writeHead(200,{'Content-Length':selected.body.length});
    res.end(req.method==='HEAD'?undefined:selected.body);return true;
  };
}
