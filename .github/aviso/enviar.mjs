// Dá um Check: envia o aviso de posts novos. Roda no GitHub Actions do repositório do cliente.
// Os endereços dos celulares chegam cifrados da planilha; só a chave VAPID_PRIVATE deste repositório abre.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createECDH, createHash, createDecipheriv } from "node:crypto";

const b64 = s => Buffer.from(s, "base64url");
export function ler(html) {
  const json = nome => { const m = html.match(new RegExp("^const " + nome + " = (.*);\\s*$", "m")); return m ? JSON.parse(m[1]) : null; };
  return { config: json("CONFIG") || {}, posts: json("POSTS") || [] };
}
export function abrir(cifra, privada) {
  const [v, e, iv, c] = String(cifra).split(".");
  if (v !== "v1") throw new Error("formato");
  const ec = createECDH("prime256v1"); ec.setPrivateKey(b64(privada));
  const chave = createHash("sha256").update(ec.computeSecret(b64(e))).digest(), dados = b64(c);
  const d = createDecipheriv("aes-256-gcm", chave, b64(iv)); d.setAuthTag(dados.subarray(-16));
  return JSON.parse(Buffer.concat([d.update(dados.subarray(0, -16)), d.final()]).toString("utf8"));
}
// Só servidores de aviso conhecidos (Android/Chrome, iPhone/Safari, Firefox, Edge).
export const permitido = u => { try { const x = new URL(u); return x.protocol === "https:" && /(^|\.)(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/.test(x.hostname); } catch { return false; } };
export function mensagem(nome, n) {
  return { title: nome, body: "Dá um check: " + (n === 1 ? "1 post novo esperando você" : n + " posts novos esperando você"), total: n, tag: "posts-novos" };
}
// Resposta do cliente (aprovou, pediu ajuste, comentou): vai só para os aparelhos da equipe.
export function resposta(dados, quando, posts, nome, equipe) {
  const t = Date.parse(quando); if (!t) return null;
  const perto = l => (l || []).map(x => ({ x, d: Math.abs(Date.parse(x.ts) - t) })).filter(o => o.d < 1000).sort((a, b) => a.d - b.d)[0];
  const a = perto(dados.aprovacoes), c = perto(dados.comentarios), r = !c || (a && a.d <= c.d) ? a : c;
  if (!r || r.x.equipe || r.x.nome === equipe) return null;
  const x = r.x, quem = x.nome || "Cliente", p = posts.find(q => q.id === x.post), post = p && p.formato && p.data ? `${p.formato} de ${p.data.slice(8, 10)}/${p.data.slice(5, 7)}` : x.post;
  if (r === c) return { title: nome, body: `${quem} comentou · ${post}${Number(x.lamina) ? ", lâmina " + Number(x.lamina) : ""}: ${String(x.texto).slice(0, 220)}`, tag: "resposta-" + t };
  if (x.status !== "aprovado" && x.status !== "ajuste") return null;
  return { title: nome, body: `${quem} ${x.status === "aprovado" ? "aprovou" : "pediu ajuste"} · ${post}`, tag: "resposta-" + t };
}
export function novos(antes, agora) {
  if (!agora.config.lote || antes.config.lote === agora.config.lote) return 0;
  const ja = new Set(antes.posts.map(p => p.id));
  return agora.posts.filter(p => !ja.has(p.id)).length;
}

async function principal() {
  const { VAPID_PRIVATE, ANTES, EVENTO, PARA, RESPOSTA, GITHUB_REPOSITORY } = process.env, manual = EVENTO === "workflow_dispatch", teste = manual && !RESPOSTA;
  const agora = ler(readFileSync("index.html", "utf8")), cfg = agora.config, nome = (cfg.app && cfg.app.nome) || cfg.nome;
  if (!VAPID_PRIVATE || !cfg.push) return console.log("Avisos ainda não configurados neste cliente.");
  let msg;
  if (teste) msg = { title: nome, body: "Teste: os avisos estão funcionando.", tag: "teste" };
  else if (manual) {
    const d = await (await fetch(cfg.scriptUrl + "?chave=" + encodeURIComponent(cfg.chave))).json();
    msg = resposta(d, RESPOSTA, agora.posts, nome, cfg.equipe || "Rafael Dias");
    if (!msg) return console.log("Resposta não encontrada ou da própria equipe: nada a avisar.");
  } else {
    let antes = { config: {}, posts: [] };
    try { antes = ler(execFileSync("git", ["show", ANTES + ":index.html"], { encoding: "utf8", maxBuffer: 5e7 })); } catch { return console.log("Sem versão anterior para comparar: nada a avisar."); }
    const n = novos(antes, agora);
    if (!n) return console.log("Nenhum post novo neste envio: nada a avisar.");
    msg = mensagem(nome, n);
    // Espera o site mostrar os posts novos antes de chamar o cliente.
    const [dono, repo] = GITHUB_REPOSITORY.split("/"), url = `https://${dono}.github.io/${repo}/index.html`;
    let noAr = false;
    for (let i = 0; i < 40 && !noAr; i++) {
      try { noAr = ler(await (await fetch(url + "?t=" + Date.now())).text()).config.lote === cfg.lote; } catch { /* tenta de novo */ }
      if (!noAr) await new Promise(r => setTimeout(r, 15000));
    }
    if (!noAr) throw new Error("O site não atualizou em 10 minutos. Aviso não enviado.");
  }
  const { default: webpush } = await import("web-push");
  webpush.setVapidDetails("https://rafaelsdias.github.io", cfg.push, VAPID_PRIVATE.trim());
  const r = await (await fetch(cfg.scriptUrl + "?lista=celulares&chave=" + encodeURIComponent(cfg.chave))).json();
  if (!r.ok) throw new Error("A planilha não devolveu a lista de celulares.");
  let ok = 0, sairam = 0, falhas = 0; const vistos = new Set();
  for (const { cifra } of r.celulares) {
    let d; try { d = abrir(cifra, VAPID_PRIVATE.trim()); } catch { continue; }   // não é deste cliente ou está corrompido
    if (!d.sub || !permitido(d.sub.endpoint) || vistos.has(d.sub.endpoint)) continue;
    vistos.add(d.sub.endpoint);
    if ((RESPOSTA || (teste && PARA !== "todos")) && !d.equipe) continue;
    try { await webpush.sendNotification(d.sub, JSON.stringify(msg), { TTL: 259200, urgency: "high" }); ok++; }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) sairam++; else { falhas++; console.log("Falha no envio, código " + (e.statusCode || "sem resposta")); } }
  }
  console.log(`Enviados: ${ok}. Aparelhos que desligaram os avisos: ${sairam}. Falhas: ${falhas}.`);
  if (falhas && !ok) process.exitCode = 1;
}
if (process.env.GITHUB_ACTIONS) await principal();
