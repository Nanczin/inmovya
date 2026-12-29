// Empacota a extensão Inmovya Scale (pasta inmovya-scale) em public/downloads/inmovya-scale.zip
// a cada build: a versão que está no código é sempre a que fica para download no Inmovya.
import { readdirSync, readFileSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { zipSync } from "fflate";

const raiz = "inmovya-scale";
const fora = [/^inmovya-scale\//, /^native-host\//, /(^|\/)node_modules\//, /(^|\/)\./, /\.md$/i];
const arquivos = {};
const andar = (dir) => {
  for (const nome of readdirSync(dir)) {
    const caminho = join(dir, nome);
    const rel = relative(raiz, caminho).replace(/\\/g, "/");
    if (statSync(caminho).isDirectory()) { if (!fora.some((r) => r.test(rel + "/"))) andar(caminho); continue; }
    if (fora.some((r) => r.test(rel))) continue;
    arquivos[`inmovya-scale/${rel}`] = new Uint8Array(readFileSync(caminho));
  }
};
andar(raiz);
const manifesto = JSON.parse(readFileSync(join(raiz, "manifest.json"), "utf8"));
const zip = zipSync(arquivos, { level: 9 });
mkdirSync("public/downloads", { recursive: true });
writeFileSync("public/downloads/inmovya-scale.zip", zip);
writeFileSync("public/downloads/inmovya-scale.json", JSON.stringify({ versao: manifesto.version, gerado_em: new Date().toISOString(), tamanho: zip.length, arquivos: Object.keys(arquivos).length }));
console.log(`Inmovya Scale ${manifesto.version}: ${Object.keys(arquivos).length} arquivos, ${(zip.length / 1024).toFixed(0)} KB`);
