// ============================================================
// Estado das salas, no Redis
//
// Aqui mora o que a partida sabe sobre si: qual quiz, quem é o
// apresentador, em que fase está e quem entrou.
//
// Por que no Redis e não em memória do processo:
//
//   - Reiniciar a API no meio de uma partida não pode zerar o
//     placar de 40 pessoas. Com `--watch` ligado, isso aconteceria
//     toda vez que você salvasse um arquivo.
//   - Quando o sistema rodar em mais de uma instância, os
//     jogadores da mesma sala podem cair em servidores
//     diferentes. Memória de processo não é compartilhada.
//
// Por que no Redis e não no Postgres: esse estado muda a cada
// segundo e some quando o jogo acaba. O que merece disco é o
// resultado final, e isso é a fase 5.
//
// Todas as chaves têm prazo de validade. Sala abandonada — e vai
// haver muita, porque ninguém "fecha" uma sala, as pessoas só
// fecham a aba — desaparece sozinha.
// ============================================================

import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

import { redis } from "../redis.js";

// 6 horas. Generoso de propósito: é melhor uma sala esquecida
// ocupar memória por uma tarde do que uma apresentação longa
// morrer no meio porque o prazo era curto.
export const VALIDADE_SEGUNDOS = 6 * 60 * 60;

const chaveSala = (codigo) => `sala:${codigo}`;

// O índice do lobby: id do lobby -> código da sala. O lobby lista as
// salas por um id próprio, e não pelo código, porque o código de uma
// sala privada é segredo — ele entra direto, sem senha.
//
// Não expira junto com as salas (é uma chave só para todas): quem
// lista apaga daqui as entradas cuja sala já sumiu.
const CHAVE_LOBBY = "salas:lobby";
const chaveJogadores = (codigo) => `sala:${codigo}:jogadores`;

// Quem está com a conexão viva AGORA. Separado da lista de
// jogadores de propósito: cair não é sair.
//
// Se a queda apagasse a pessoa da sala, ela perderia a pontuação
// ao reconectar — e, pior, reconectar seria recusado por
// "apelido em uso" pelo próprio fantasma dela.
const chaveOnline = (codigo) => `sala:${codigo}:online`;

// Quando cada jogador entrou pela primeira vez: jogadorId -> ms. Se
// quem apresenta sai, a sala passa para quem chegou primeiro (entre
// quem tem conta) — ver escolherSucessor.
const chaveChegada = (codigo) => `sala:${codigo}:chegada`;

// Quem apresenta tirou da sala: jogadorId -> { apelido, usuarioId }.
// Separado da lista de jogadores, e não apagado por voltarParaEspera:
// banido vale até a sala acabar, não só até o fim da partida.
const chaveBanidos = (codigo) => `sala:${codigo}:banidos`;

// O quiz de quem montou um sem conta e foi jogar na hora: vive só
// aqui, com a sala, e some com ela. Nunca vai para o banco.
const chaveQuizTemporario = (codigo) => `sala:${codigo}:quiz-temporario`;

// Os quizzes que esta sala já apresentou. Cada um conta UM acesso
// por sala, por mais que quem apresenta troque de um para o outro.
const chaveQuizzesApresentados = (codigo) => `sala:${codigo}:quizzes`;

// Quantas pessoas cabem numa sala. Limite existe para o broadcast
// não virar um problema: cada resposta recebida gera uma mensagem
// para todo mundo, então o custo cresce com o quadrado do número
// de jogadores.
export const MAX_JOGADORES = 200;
// O menor limite que quem apresenta pode pôr na sala.
export const MIN_LIMITE = 2;

// ------------------------------------------------------------
// A chave de quem apresenta
//
// Quem apresenta é reconhecido pela conta (o cookie) — ou, sem
// conta, por esta chave: um segredo que só a tela de apresentar
// recebe, ao abrir a sala (ou ao herdá-la de quem saiu). É o mesmo
// papel do id que o jogador sem conta guarda para voltar ao lugar.
// No Redis fica só o hash: quem ler o banco não monta uma chave.
// ------------------------------------------------------------

const hashDaChave = (chave) => createHash("sha256").update(chave).digest("hex");

/** Uma chave nova: { chave } para entregar, { hash } para guardar. */
export function novaChave() {
  const chave = randomBytes(24).toString("base64url");
  return { chave, hash: hashDaChave(chave) };
}

/** A chave confere com o hash guardado? Comparação em tempo constante. */
export function conferirChave(chave, hash) {
  if (typeof chave !== "string" || !chave || !hash) return false;
  const a = Buffer.from(hashDaChave(chave));
  const b = Buffer.from(hash);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Cria a sala. O código já vem pronto de quem chamou, porque é
 * ele que trata a colisão (ver rotas/salas.js).
 *
 * Devolve false se o código já estiver em uso.
 */
export async function criar(codigo, {
  quizId, apresentadorId = null, titulo, quantidade = null, segundos = null,
  publica = false, senhaHash = null, noCatalogo = false, limite = MAX_JOGADORES,
  disponiveis = null, apresentadorJoga = false, chaveHash = null, apresentadorApelido = null,
  quizTemporario = null
}) {
  // HSETNX grava só se a chave ainda não tiver aquele campo, numa
  // operação atômica. É o mesmo raciocínio do UNIQUE do banco:
  // duas requisições simultâneas com o mesmo código sorteado não
  // podem criar duas salas — uma das duas precisa perder.
  // (Vazio para o quiz temporário: o que importa é o campo existir.)
  const criou = await redis.hsetnx(chaveSala(codigo), "quiz_id", quizId == null ? "" : String(quizId));

  if (criou === 0) return false;

  const idLobby = randomUUID();

  const lote = redis.multi();

  // O quiz de abertura já contou um acesso (ver rotas/salas.js):
  // trocar de volta para ele nesta sala não conta outro.
  if (quizId != null) {
    lote.sadd(chaveQuizzesApresentados(codigo), String(quizId)).expire(chaveQuizzesApresentados(codigo), VALIDADE_SEGUNDOS);
  }
  if (quizTemporario) {
    lote.set(chaveQuizTemporario(codigo), JSON.stringify(quizTemporario), "EX", VALIDADE_SEGUNDOS);
  }

  await lote
    .hset(chaveSala(codigo), {
      // Quiz temporário: montado sem conta, joga-se só nesta sala.
      temporario: quizTemporario ? "1" : "0",
      // Vazio quando quem apresenta não tem conta: aí vale a chave.
      apresentador_id: apresentadorId == null ? "" : String(apresentadorId),
      chave_apresentador: chaveHash ?? "",
      // O nome de quem apresenta sem conta (com conta, vem da conta).
      apresentador_apelido: apresentadorApelido ?? "",
      titulo,
      fase: "aguardando",
      criada_em: new Date().toISOString(),
      // Como o apresentador quis a partida: quantas perguntas e
      // quantos segundos cada. Vazio é "todas, cada uma com o seu
      // tempo" — o jeito de antes.
      quantidade: quantidade === null ? "" : String(quantidade),
      segundos: segundos === null ? "" : String(segundos),
      // Quantas perguntas ativas o quiz tinha ao entrar na sala: o
      // telão mostra "10 de 30" e não deixa pedir mais do que há.
      disponiveis: disponiveis === null ? "" : String(disponiveis),
      // Quem pode entrar pelo lobby. Pública: qualquer um, com um
      // clique. Privada: com a senha, pelo lobby ou pelo código. A
      // senha mora aqui só como hash.
      publica: publica ? "1" : "0",
      senha_hash: senhaHash ?? "",
      // O lobby só mostra o título de quiz que passou pela moderação.
      no_catalogo: noCatalogo ? "1" : "0",
      lobby_id: idLobby,
      // Quantas partidas esta sala já começou: depois do fim, ela volta
      // para a espera e pode jogar de novo (ver voltarParaEspera).
      rodada: "1",
      // Quantas pessoas cabem: o lobby mostra "3/10" e "Cheia".
      limite: String(limite),
      // Quem apresenta também joga (o padrão de quem abre pelo site):
      // entra na lista com este id e responde pelo telão. Desligado, só
      // conduz. O id existe sempre, para ligar depois sem trocar de lugar.
      apresentador_joga: apresentadorJoga ? "1" : "0",
      jogador_apresentador: randomUUID()
    })
    .expire(chaveSala(codigo), VALIDADE_SEGUNDOS)
    .hset(CHAVE_LOBBY, idLobby, codigo)
    .exec();

  return true;
}

/** Devolve os dados da sala, ou null se ela não existe (ou expirou). */
export async function ler(codigo) {
  const dados = await redis.hgetall(chaveSala(codigo));

  // hgetall de chave inexistente devolve um objeto VAZIO, não
  // null. Confundir os dois é um erro clássico com Redis.
  if (!dados || Object.keys(dados).length === 0) return null;

  return {
    codigo,
    quizId: dados.quiz_id ? Number(dados.quiz_id) : null,
    temporario: dados.temporario === "1",
    apresentadorId: dados.apresentador_id ? Number(dados.apresentador_id) : null,
    chaveApresentador: dados.chave_apresentador || null,
    apresentadorApelido: dados.apresentador_apelido || null,
    titulo: dados.titulo,
    fase: dados.fase,
    criadaEm: dados.criada_em,
    quantidade: dados.quantidade ? Number(dados.quantidade) : null,
    segundos: dados.segundos ? Number(dados.segundos) : null,
    disponiveis: dados.disponiveis ? Number(dados.disponiveis) : null,
    apresentadorAusenteDesde: dados.apresentador_ausente_desde ?? null,
    publica: dados.publica === "1",
    senhaHash: dados.senha_hash || null,
    noCatalogo: dados.no_catalogo === "1",
    idLobby: dados.lobby_id ?? null,
    totalPerguntas: dados.total_perguntas ? Number(dados.total_perguntas) : null,
    indice: dados.indice === undefined ? null : Number(dados.indice),
    rodada: Number(dados.rodada ?? 1),
    limite: Number(dados.limite ?? MAX_JOGADORES),
    apresentadorJoga: dados.apresentador_joga === "1",
    jogadorDoApresentador: dados.jogador_apresentador ?? null,
    ultimaPartida: dados.ultima_partida ?? null
  };
}

/**
 * Muda a sala sem fechar e abrir outra: o quiz, a partida montada,
 * quem pode entrar e quantos cabem. Só os campos presentes mudam.
 * Quem confere se pode é a rota (ver PATCH em rotas/salas.js).
 */
export async function atualizar(codigo, campos) {
  const hash = {};
  if ("quizId" in campos) hash.quiz_id = String(campos.quizId);
  if ("titulo" in campos) hash.titulo = campos.titulo;
  if ("noCatalogo" in campos) hash.no_catalogo = campos.noCatalogo ? "1" : "0";
  if ("quantidade" in campos) hash.quantidade = campos.quantidade === null ? "" : String(campos.quantidade);
  if ("segundos" in campos) hash.segundos = campos.segundos === null ? "" : String(campos.segundos);
  if ("disponiveis" in campos) hash.disponiveis = String(campos.disponiveis);
  if ("publica" in campos) hash.publica = campos.publica ? "1" : "0";
  if ("senhaHash" in campos) hash.senha_hash = campos.senhaHash ?? "";
  if ("limite" in campos) hash.limite = String(campos.limite);
  if ("apresentadorJoga" in campos) hash.apresentador_joga = campos.apresentadorJoga ? "1" : "0";
  if ("temporario" in campos) hash.temporario = campos.temporario ? "1" : "0";

  if (Object.keys(hash).length > 0) await redis.hset(chaveSala(codigo), hash);
}

/** As perguntas do quiz temporário da sala, no formato da partida (ou null). */
export async function lerQuizTemporario(codigo) {
  const bruto = await redis.get(chaveQuizTemporario(codigo));
  return bruto ? JSON.parse(bruto) : null;
}

/**
 * Anota que esta sala apresentou este quiz. Devolve true na primeira
 * vez: é quando o acesso conta.
 */
export async function anotarQuizApresentado(codigo, quizId) {
  const [[, novo]] = await redis
    .multi()
    .sadd(chaveQuizzesApresentados(codigo), String(quizId))
    .expire(chaveQuizzesApresentados(codigo), VALIDADE_SEGUNDOS)
    .exec();
  return novo === 1;
}

/**
 * Como os resultados desta partida se chamam no Postgres. A primeira
 * da sala usa o código, como sempre; as seguintes, "código-2",
 * "código-3"... — os resultados são únicos por (sala, jogador), e a
 * segunda partida com as mesmas pessoas seria descartada.
 */
export function chaveDaPartida(sala) {
  return sala.rodada > 1 ? `${sala.codigo}-${sala.rodada}` : sala.codigo;
}

/** Anota qual foi a última partida terminada (é ela que as estrelas avaliam). */
export async function marcarUltimaPartida(codigo, chave) {
  await redis.hset(chaveSala(codigo), "ultima_partida", chave);
}

/**
 * As salas do lobby, das mais novas para as mais velhas. Cada item é
 * a sala de ler() mais quantos jogadores tem.
 *
 * Entrada cuja sala expirou ou foi encerrada sai do índice aqui.
 */
export async function listarLobby() {
  const indice = await redis.hgetall(CHAVE_LOBBY);
  const lista = [];

  for (const [id, codigo] of Object.entries(indice)) {
    const sala = await ler(codigo);
    if (!sala || sala.idLobby !== id) {
      await redis.hdel(CHAVE_LOBBY, id);
      continue;
    }
    lista.push({ ...sala, jogadores: await redis.hlen(chaveJogadores(codigo)) });
  }

  return lista.sort((a, b) => (b.criadaEm ?? "").localeCompare(a.criadaEm ?? ""));
}

/** O código da sala de um id do lobby, ou null. */
export async function codigoDoLobby(id) {
  return (await redis.hget(CHAVE_LOBBY, id)) ?? null;
}

export async function existe(codigo) {
  return (await redis.exists(chaveSala(codigo))) === 1;
}

/**
 * Entra na sala.
 *
 * Devolve { ok: true } ou { ok: false, motivo }.
 *
 * O apelido é a identidade do jogador na partida, então precisa
 * ser único dentro dela — duas "Ana" no placar não dizem a
 * ninguém quem ganhou.
 */
export async function entrar(codigo, { jogadorId, apelido }) {
  if (!(await existe(codigo))) return { ok: false, motivo: "sala-inexistente" };

  const jogadores = await redis.hgetall(chaveJogadores(codigo));
  const limite = Number((await redis.hget(chaveSala(codigo), "limite")) ?? MAX_JOGADORES);

  // Quem já está na lista (caiu e voltou) tem o lugar garantido: a
  // sala cheia barra só quem chega agora.
  if (!(jogadorId in jogadores) && Object.keys(jogadores).length >= limite) {
    return { ok: false, motivo: "sala-cheia" };
  }

  const repetido = Object.entries(jogadores).some(
    ([id, nome]) => id !== jogadorId && nome.toLowerCase() === apelido.toLowerCase()
  );

  if (repetido) return { ok: false, motivo: "apelido-em-uso" };

  await redis
    .multi()
    .hset(chaveJogadores(codigo), jogadorId, apelido)
    .expire(chaveJogadores(codigo), VALIDADE_SEGUNDOS)
    .hset(chaveOnline(codigo), jogadorId, "1")
    .expire(chaveOnline(codigo), VALIDADE_SEGUNDOS)
    // Só a primeira chegada conta: cair e voltar não manda para o fim da fila.
    .hsetnx(chaveChegada(codigo), jogadorId, String(Date.now()))
    .expire(chaveChegada(codigo), VALIDADE_SEGUNDOS)
    .exec();

  return { ok: true };
}

/**
 * Quem passa a apresentar se quem apresenta sai: entre quem está
 * conectado AGORA, quem chegou primeiro — com ou sem conta (sem
 * conta, a tela de apresentar dele é reconhecida pela chave que ele
 * recebe). Devolve { jogadorId, usuarioId, apelido } ou null.
 *
 * `exceto` é quem não serve — quem acabou de sair, ou quem recebeu a
 * sala e não apareceu.
 */
export async function escolherSucessor(codigo, exceto = []) {
  const [online, jogadores, contas, chegada] = await Promise.all([
    redis.hgetall(chaveOnline(codigo)),
    redis.hgetall(chaveJogadores(codigo)),
    lerContas(codigo),
    redis.hgetall(chaveChegada(codigo))
  ]);

  const candidatos = Object.keys(online)
    .filter((id) => online[id] === "1" && jogadores[id] && !exceto.includes(id))
    .sort((a, b) => Number(chegada[a] ?? Infinity) - Number(chegada[b] ?? Infinity));

  if (candidatos.length === 0) return null;
  const jogadorId = candidatos[0];
  return { jogadorId, usuarioId: contas[jogadorId] ?? null, apelido: jogadores[jogadorId] };
}

/**
 * A sala muda de mãos: `sucessor` passa a apresentar, e a jogar como
 * quem apresenta (com o mesmo id de jogador — os pontos ficam). Fica
 * "ausente" até a tela de apresentar dele se conectar: se não se
 * conectar, a sala passa adiante de novo.
 */
export async function transferirApresentacao(codigo, sucessor, chaveHash) {
  await redis.hset(chaveSala(codigo), {
    apresentador_id: sucessor.usuarioId == null ? "" : String(sucessor.usuarioId),
    apresentador_apelido: sucessor.apelido ?? "",
    // A chave de quem saiu deixa de valer: a tela dele não reassume.
    chave_apresentador: chaveHash,
    jogador_apresentador: sucessor.jogadorId,
    apresentador_joga: "1",
    apresentador_ausente_desde: String(Date.now())
  });
}

/**
 * O id com que quem apresenta joga nesta sala. Sala aberta antes de
 * existir o campo ganha um agora (HSETNX: duas conexões ao mesmo tempo
 * ficam com o mesmo).
 */
export async function jogadorDoApresentador(codigo) {
  await redis.hsetnx(chaveSala(codigo), "jogador_apresentador", randomUUID());
  return redis.hget(chaveSala(codigo), "jogador_apresentador");
}

/**
 * Põe quem apresenta na lista de quem joga. Sem as travas de entrar():
 * a sala é dele — cheia ou não, ele cabe —, e o nome já vem livre de
 * quem chamou.
 */
export async function colocarApresentador(codigo, jogadorId, apelido) {
  await redis
    .multi()
    .hset(chaveJogadores(codigo), jogadorId, apelido)
    .expire(chaveJogadores(codigo), VALIDADE_SEGUNDOS)
    .hset(chaveOnline(codigo), jogadorId, "1")
    .expire(chaveOnline(codigo), VALIDADE_SEGUNDOS)
    .exec();
}

/**
 * A conexão caiu, mas a pessoa continua na partida.
 *
 * Na sala de espera, quem fecha a aba some da lista — ninguém
 * quer um saguão cheio de gente que desistiu. Durante o jogo,
 * fica: a pontuação é dela, e o wi-fi pode voltar.
 */
export async function marcarOffline(codigo, jogadorId) {
  await redis.hdel(chaveOnline(codigo), jogadorId);

  const fase = await redis.hget(chaveSala(codigo), "fase");
  if (fase === "aguardando") await redis.hdel(chaveJogadores(codigo), jogadorId);
}

export async function sair(codigo, jogadorId) {
  await redis.hdel(chaveJogadores(codigo), jogadorId);
  await redis.hdel(chaveOnline(codigo), jogadorId);
}

/** Lista de jogadores, em ordem alfabética para a tela não dançar. */
export async function listarJogadores(codigo) {
  const [jogadores, online] = await Promise.all([
    redis.hgetall(chaveJogadores(codigo)),
    redis.hgetall(chaveOnline(codigo))
  ]);

  return Object.entries(jogadores)
    .map(([id, apelido]) => ({ id, apelido, online: online[id] === "1" }))
    .sort((a, b) => a.apelido.localeCompare(b.apelido, "pt-BR"));
}

export async function mudarFase(codigo, fase) {
  await redis.hset(chaveSala(codigo), "fase", fase);
}

/**
 * Quem apresenta tira alguém da sala, e de vez: a pessoa sai da lista,
 * do placar e da pergunta no ar, e não entra de novo nesta sala.
 *
 * Como a pessoa é reconhecida na volta (ver estaBanido): com conta,
 * pela conta. Sem conta, pelo id da aba e pelo apelido — é o que há.
 * Quem fizer questão volta com outro apelido numa aba nova; para isso
 * existe a sala privada, com uma senha que quem apresenta pode trocar.
 */
export async function banir(codigo, jogadorId, { apelido, usuarioId = null }) {
  const indice = await redis.hget(chaveSala(codigo), "indice");

  const lote = redis
    .multi()
    .hset(chaveBanidos(codigo), jogadorId, JSON.stringify({ apelido, usuarioId }))
    .expire(chaveBanidos(codigo), VALIDADE_SEGUNDOS)
    .hdel(chaveJogadores(codigo), jogadorId)
    .hdel(chaveOnline(codigo), jogadorId)
    .hdel(chavePontos(codigo), jogadorId)
    .hdel(chaveSequencias(codigo), jogadorId)
    .hdel(chaveContas(codigo), jogadorId)
    .hdel(chaveEspectadores(codigo), jogadorId)
    .hdel(chaveChegada(codigo), jogadorId);

  // A resposta dela à pergunta no ar sai junto: não conta em "quantos
  // responderam" nem na distribuição que o telão vai mostrar.
  if (indice !== null) lote.hdel(chaveRespostas(codigo, indice), jogadorId);

  await lote.exec();
}

/** Desfaz um banimento. Devolve false se a pessoa não estava banida. */
export async function desbanir(codigo, jogadorId) {
  return (await redis.hdel(chaveBanidos(codigo), jogadorId)) === 1;
}

/** Os banidos desta sala, em ordem alfabética: [{ id, apelido, usuarioId }]. */
export async function listarBanidos(codigo) {
  const bruto = await redis.hgetall(chaveBanidos(codigo));
  return Object.entries(bruto)
    .map(([id, valor]) => ({ id, ...JSON.parse(valor) }))
    .sort((a, b) => a.apelido.localeCompare(b.apelido, "pt-BR"));
}

/**
 * Quem está chegando foi banido? `jogadorId` é o que a aba mandou (a
 * retomada), `usuarioId` a conta do cookie e `apelido` o digitado por
 * quem entra sem conta.
 */
export async function estaBanido(codigo, { jogadorId = null, usuarioId = null, apelido = null }) {
  const nome = apelido?.toLowerCase();

  return (await listarBanidos(codigo)).some(
    (banido) =>
      (jogadorId && banido.id === jogadorId) ||
      (usuarioId && banido.usuarioId === usuarioId) ||
      // O apelido só barra quem também vem sem conta: o nome de uma
      // conta não é escolha da pessoa, e ela pode ter o mesmo nome
      // de quem foi banido sem ter nada com isso.
      (!usuarioId && !banido.usuarioId && nome && banido.apelido.toLowerCase() === nome)
  );
}

/**
 * Depois do fim, a sala volta para a espera: o placar zera, as
 * perguntas saem, e quem apresenta pode começar outra partida com
 * quem ficou. Quem saiu durante a partida sai da lista — na espera,
 * a lista é de quem está aqui.
 */
export async function voltarParaEspera(codigo) {
  const [totalBruto, rodadaBruta] = await redis.hmget(chaveSala(codigo), "total_perguntas", "rodada");
  const total = Number(totalBruto ?? 0);

  const chaves = [chavePerguntas(codigo), chavePontos(codigo), chaveSequencias(codigo), chaveEspectadores(codigo)];
  for (let i = 0; i < total; i++) chaves.push(chaveRespostas(codigo, i), chaveFechou(codigo, i), chaveAvancou(codigo, i));

  const [jogadores, online] = await Promise.all([
    redis.hgetall(chaveJogadores(codigo)),
    redis.hgetall(chaveOnline(codigo))
  ]);
  const foram = Object.keys(jogadores).filter((id) => online[id] !== "1");

  const lote = redis
    .multi()
    .del(...chaves)
    .hdel(chaveSala(codigo), "indice", "inicio_ms", "fechou_em_ms", "total_perguntas")
    .hset(chaveSala(codigo), { fase: "aguardando", rodada: String(Number(rodadaBruta ?? 1) + 1) });
  if (foram.length > 0) lote.hdel(chaveJogadores(codigo), ...foram);
  await lote.exec();
}

/** Apaga a sala e tudo dela. Usado quando o apresentador some de vez. */
export async function encerrar(codigo) {
  const idLobby = await redis.hget(chaveSala(codigo), "lobby_id");
  if (idLobby) await redis.hdel(CHAVE_LOBBY, idLobby);

  await redis.del(
    chaveSala(codigo),
    chaveJogadores(codigo),
    chaveOnline(codigo),
    chaveContas(codigo),
    chaveBanidos(codigo),
    chaveQuizzesApresentados(codigo),
    chaveChegada(codigo),
    chaveQuizTemporario(codigo)
  );
}

// ============================================================
// Estado da partida em andamento
//
// Tudo aqui vive no Redis pelo mesmo motivo do resto: a partida
// precisa sobreviver a um restart do servidor. O que NÃO
// sobrevive é o cronômetro (um setTimeout no processo) — essa
// limitação está anotada em partida.js.
// ============================================================

const chavePerguntas = (codigo) => `sala:${codigo}:perguntas`;
const chaveRespostas = (codigo, indice) => `sala:${codigo}:respostas:${indice}`;
const chavePontos = (codigo) => `sala:${codigo}:pontos`;
const chaveContas = (codigo) => `sala:${codigo}:contas`;
const chaveSequencias = (codigo) => `sala:${codigo}:sequencias`;
const chaveFechou = (codigo, indice) => `sala:${codigo}:fechou:${indice}`;
const chaveAvancou = (codigo, indice) => `sala:${codigo}:avancou:${indice}`;

// Quem chegou no meio de uma pergunta: jogadorId -> índice dela. Essa
// a pessoa só assiste; responde a partir da próxima.
const chaveEspectadores = (codigo) => `sala:${codigo}:espectadores`;

export async function marcarEspectador(codigo, jogadorId, indice) {
  await redis.hset(chaveEspectadores(codigo), jogadorId, String(indice));
  await redis.expire(chaveEspectadores(codigo), VALIDADE_SEGUNDOS);
}

export async function ehEspectador(codigo, jogadorId, indice) {
  return (await redis.hget(chaveEspectadores(codigo), jogadorId)) === String(indice);
}

/** Quantos só assistem a esta pergunta (não contam em "todos responderam"). */
export async function contarEspectadores(codigo, indice) {
  const todos = await redis.hvals(chaveEspectadores(codigo));
  return todos.filter((i) => i === String(indice)).length;
}

/**
 * Anota que este jogador da sala é esta conta.
 *
 * Fica separado da lista de jogadores de propósito: a lista vai
 * para o telão e para todo mundo na sala, e o id da conta de
 * alguém não é da conta dos outros. Este hash só é lido no fim,
 * para gravar o resultado.
 */
export async function vincularConta(codigo, jogadorId, usuarioId) {
  await redis.hset(chaveContas(codigo), jogadorId, String(usuarioId));
  await redis.expire(chaveContas(codigo), VALIDADE_SEGUNDOS);
}

/** jogadorId -> usuarioId, só de quem entrou logado. */
export async function lerContas(codigo) {
  const bruto = await redis.hgetall(chaveContas(codigo));
  return Object.fromEntries(Object.entries(bruto).map(([j, u]) => [j, Number(u)]));
}

/**
 * Guarda as perguntas do quiz na sala.
 *
 * Elas são copiadas do Postgres uma vez, no começo da partida, e
 * não lidas de novo a cada pergunta. Dois motivos: o banco sai do
 * caminho crítico do jogo, e editar o quiz no meio de uma partida
 * deixa de bagunçar quem já está jogando.
 */
export async function guardarPerguntas(codigo, perguntas) {
  await redis
    .multi()
    .set(chavePerguntas(codigo), JSON.stringify(perguntas))
    .expire(chavePerguntas(codigo), VALIDADE_SEGUNDOS)
    // Para o lobby dizer "pergunta 3 de 10" sem ler as perguntas todas.
    .hset(chaveSala(codigo), "total_perguntas", String(perguntas.length))
    .exec();
}

export async function lerPerguntas(codigo) {
  const bruto = await redis.get(chavePerguntas(codigo));
  return bruto ? JSON.parse(bruto) : null;
}

/** Marca qual pergunta está no ar e quando ela começou. */
export async function abrirPergunta(codigo, indice, inicioMs) {
  await redis.hset(chaveSala(codigo), {
    fase: "pergunta",
    indice: String(indice),
    inicio_ms: String(inicioMs)
  });
}

export async function lerPerguntaAberta(codigo) {
  const dados = await redis.hmget(chaveSala(codigo), "fase", "indice", "inicio_ms", "fechou_em_ms");

  return {
    fase: dados[0],
    indice: dados[1] === null ? null : Number(dados[1]),
    inicioMs: dados[2] === null ? null : Number(dados[2]),
    // Quando a pergunta fechou: é daí que conta a pausa do resultado
    // até a próxima (e de onde ela é retomada depois de um restart).
    fechouEmMs: dados[3] === null ? null : Number(dados[3])
  };
}

/** A pergunta fechou: a sala mostra o resultado, desde agora. */
export async function marcarResultado(codigo, agoraMs) {
  await redis.hset(chaveSala(codigo), { fase: "resultado", fechou_em_ms: String(agoraMs) });
}

/**
 * Reserva o direito de avançar do resultado desta pergunta para a
 * próxima. Só o primeiro ganha — o mesmo raciocínio de
 * reservarFechamento: o avanço pode ser disparado por dois relógios
 * (o desta instância e o retomado depois de um restart, ou o de outra
 * instância), e abrir a mesma pergunta duas vezes zeraria o tempo de
 * quem já está respondendo.
 */
export async function reservarAvanco(codigo, indice) {
  const reservou = await redis.set(chaveAvancou(codigo, indice), "1", "EX", VALIDADE_SEGUNDOS, "NX");
  return reservou === "OK";
}

/**
 * Registra a resposta de um jogador — ou a troca, se ele mudou de
 * ideia. Vale a última escolha, e o tempo dela.
 *
 * Trocar não dá vantagem: ninguém sabe se acertou antes de a
 * pergunta fechar, e aí é para todo mundo junto. (Antes era a
 * primeira que valia, por HSETNX; a regra protegia contra "mandar
 * dez e ficar com a melhor", que sem saber o resultado não existe.)
 *
 * Devolve true se é a primeira resposta desta pessoa nesta pergunta:
 * só ela conta em "quantos já responderam".
 */
export async function registrarResposta(codigo, indice, jogadorId, resposta) {
  const nova = await redis.hset(
    chaveRespostas(codigo, indice),
    jogadorId,
    JSON.stringify(resposta)
  );

  await redis.expire(chaveRespostas(codigo, indice), VALIDADE_SEGUNDOS);

  return nova === 1;
}

/**
 * Reserva o direito de fechar a pergunta. Só o primeiro ganha.
 *
 * Fechar uma pergunta soma os pontos, e ela pode ser fechada por
 * dois caminhos ao mesmo tempo: o cronômetro e a folga depois da
 * última resposta (ver partida.fecharEmBreve). Com duas
 * pessoas respondendo no mesmo instante, as DUAS viam "todo mundo
 * respondeu" e as duas fechavam — e quem acertou ganhava os
 * pontos em dobro.
 *
 * SET NX é o mesmo raciocínio do HSETNX da criação da sala: a decisão
 * de quem chegou primeiro é atômica no Redis. Um "if fase ===
 * 'pergunta'" no JavaScript seria atravessado pelas duas
 * mensagens, que leriam a fase antes de qualquer uma mudá-la.
 */
export async function reservarFechamento(codigo, indice) {
  const reservou = await redis.set(
    chaveFechou(codigo, indice),
    "1",
    "EX",
    VALIDADE_SEGUNDOS,
    "NX"
  );
  return reservou === "OK";
}

export async function lerRespostas(codigo, indice) {
  const bruto = await redis.hgetall(chaveRespostas(codigo, indice));

  return Object.entries(bruto).map(([jogadorId, valor]) => ({
    jogadorId,
    ...JSON.parse(valor)
  }));
}

/** Quantos acertos seguidos cada jogador tem: { jogadorId: n }. */
export async function lerSequencias(codigo) {
  const bruto = await redis.hgetall(chaveSequencias(codigo));
  return Object.fromEntries(Object.entries(bruto).map(([id, n]) => [id, Number(n)]));
}

/**
 * Troca as sequências pelas novas. Quem não está no objeto zerou
 * (errou ou não respondeu) — por isso apaga e regrava, em vez de
 * incrementar um por um.
 */
export async function gravarSequencias(codigo, sequencias) {
  const lote = redis.multi().del(chaveSequencias(codigo));
  if (Object.keys(sequencias).length > 0) {
    lote.hset(chaveSequencias(codigo), sequencias).expire(chaveSequencias(codigo), VALIDADE_SEGUNDOS);
  }
  await lote.exec();
}

/** Soma pontos ao jogador e devolve o total novo. */
export async function somarPontos(codigo, jogadorId, pontos) {
  const total = await redis.hincrby(chavePontos(codigo), jogadorId, pontos);
  await redis.expire(chavePontos(codigo), VALIDADE_SEGUNDOS);
  return total;
}

/**
 * O placar, do maior para o menor.
 *
 * Junta os pontos com os apelidos: quem só tem ponto é um id, e
 * id não serve para ninguém ler no telão.
 */
export async function lerPlacar(codigo) {
  const [pontos, jogadores] = await Promise.all([
    redis.hgetall(chavePontos(codigo)),
    redis.hgetall(chaveJogadores(codigo))
  ]);

  return Object.entries(jogadores)
    .map(([id, apelido]) => ({ id, apelido, pontos: Number(pontos[id] ?? 0) }))
    .sort((a, b) => b.pontos - a.pontos || a.apelido.localeCompare(b.apelido, "pt-BR"));
}

/**
 * Marca a sala como aguardando a volta do apresentador.
 *
 * Sem isso, qualquer queda da conexão dele — um restart do
 * servidor em desenvolvimento, o wi-fi piscando, trocar de aba no
 * celular — encerrava a sala e derrubava todo mundo junto.
 */
export async function marcarApresentadorAusente(codigo) {
  await redis.hset(chaveSala(codigo), "apresentador_ausente_desde", String(Date.now()));
}

export async function marcarApresentadorPresente(codigo) {
  await redis.hdel(chaveSala(codigo), "apresentador_ausente_desde");
}
