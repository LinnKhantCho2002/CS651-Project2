import {build, context} from 'esbuild';
import {cp, mkdir, rm} from 'node:fs/promises';
import {watch} from 'node:fs';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
async function copyPublic() {
  await mkdir('dist/assets', {recursive: true});
  await cp('public', 'dist', {recursive: true});
  await cp(require.resolve('bootstrap/dist/css/bootstrap.min.css'), 'dist/assets/bootstrap.min.css');
}
await rm('dist', {recursive: true, force: true});
await copyPublic();
const options = {
  entryPoints: ['src/login.jsx', 'src/static.js', 'src/analytics.jsx'],
  bundle: true, outdir: 'dist/assets', minify: !process.argv.includes('--watch'),
  sourcemap: process.argv.includes('--watch'), loader: {'.svg': 'file'},
  define: {'process.env.NODE_ENV': JSON.stringify(process.argv.includes('--watch') ? 'development' : 'production')},
};
const bundles=[options,{...options,entryPoints:['src/workspace.jsx'],format:'esm',splitting:true,chunkNames:'chunks/[name]-[hash]'}];
if (process.argv.includes('--watch')) {
  await Promise.all(bundles.map(async bundle=>(await context(bundle)).watch()));
  let timer;
  watch('public', {recursive: true}, () => {clearTimeout(timer); timer = setTimeout(() => copyPublic().catch(console.error), 100);});
  console.log('Watching frontend sources; refresh the browser after changes.');
} else await Promise.all(bundles.map(bundle=>build(bundle)));
