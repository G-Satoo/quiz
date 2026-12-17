// ============================================================
// Servidor WebSocket
//
// COMO UM WEBSOCKET NASCE
//
// Ele não é um protocolo separado que abre uma porta nova. Ele
// começa como uma requisição HTTP comum, pedindo para trocar de
// protocolo:
//
//     GET /ws HTTP/1.1
//     Upgrade: websocket
//     Connection: Upgrade
//     Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==
//
// O servidor responde "101 Switching Protocols" e, a partir
// daí, aquela mesma conexão TCP deixa de falar HTTP e passa a
// trocar mensagens nos dois sentidos, até alguém fechar.
//
// É por isso que ele divide a porta 3003 com a API: do ponto de
// vista do sistema operacional, é a mesma conexão de sempre.
//
// A DIFERENÇA QUE MUDA TUDO
//
// Em HTTP, o servidor só fala quando perguntado. Aqui ele fala
// quando quiser — e é isso que permite "a pergunta 3 começou
// agora" chegar nos 40 celulares ao mesmo tempo, sem ninguém
// ficar perguntando de segundo em segundo.
//
// O PROTOCOLO DESTE PROJETO
//
// Mensagens são JSON com um campo `tipo`. Do cliente:
//
//   { tipo: "apresentar", codigo, chave? }    o dono abre a sala (pela
//                                             conta, ou pela chave)
//   { tipo: "entrar", codigo, apelido, jogadorId? }   o jogador entra
//   { tipo: "comecar" }                       o dono inicia a partida
//   { tipo: "responder", alternativaId }      o jogador responde
//   { tipo: "banir", jogadorId }              o dono tira alguém da sala
//   { tipo: "desbanir", jogadorId }           o dono desfaz o banimento
//   { tipo: "deixar-sala" }                   o dono sai: a sala passa adiante
//
// Do servidor:
//
//   { tipo: "bem-vindo", papel, sala, voce }  entrou com sucesso
//   { tipo: "jogadores", jogadores: [...] }   a lista mudou
//   { tipo: "sala-atualizada", sala }         o dono mudou a sala (quiz,
//                                             acesso, limite)
//   { tipo: "banidos", banidos: [...] }       só para o dono
//   { tipo: "voce-apresenta", codigo, chave } a sala passou para este jogador
//   { tipo: "saiu-da-sala" }                  o dono saiu (resposta ao deixar-sala)
//   { tipo: "pergunta", enunciado, ... }      uma pergunta abriu
//   { tipo: "respondeu", quantos, total,      alguém respondeu; com
//     fechaEm? }                              todos, fecha em fechaEm s
//   { tipo: "resultado", distribuicao,        a pergunta fechou; a próxima
//     proximaEm, ... }                        abre sozinha em proximaEm s
//   { tipo: "fim", placar }                   acabou a partida
//   { tipo: "sala-encerrada" }                o apresentador desistiu
//   { tipo: "erro", codigo, mensagem }        deu errado
// ============================================================

import { randomUUID } from "node:crypto";
import { WebSocketServer } from "ws";

import { pool } from "../../db/pool.js";
import { lerSessao, NOME_COOKIE } from "../servicos/sessao.js";
import { conferirSenha } from "../servicos/senha.js";
import { redis } from "../redis.js";
import { normalizarCodigo } from "../util/codigo.js";
import * as salas from "./salas.js";
import * as partida from "./partida.js";
import * as transmissao from "./transmissao.js";

// ------------------------------------------------------------
// Quem está conectado AGORA, neste processo
//
// Os objetos de conexão (sockets) são do processo: não dá para
// guardá-los no Redis, porque eles não são dado, são canos
// abertos. O Redis guarda QUEM está na sala; este Map guarda POR
// ONDE falar com cada um.
//
// Na fase 4, quando o sistema rodar em mais de uma instância,
// cada uma terá o seu Map com os seus conectados, e o pub/sub do
// Redis vai costurar os dois.
// ------------------------------------------------------------
const conexoesPorSala = new Map(); // codigo -> Set<WebSocket>

function registrar(codigo, socket) {
  if (!conexoesPorSala.has(codigo)) conexoesPorSala.set(codigo, new Set());
  conexoesPorSala.get(codigo).add(socket);
}

function remover(codigo, socket) {
  const conexoes = conexoesPorSala.get(codigo);
  if (!conexoes) return;

  conexoes.delete(socket);

  // Sala sem ninguém conectado não precisa de entrada no Map.
  // Sem esta limpeza, o Map cresceria para sempre.
  if (conexoes.size === 0) conexoesPorSala.delete(codigo);
}

function enviar(socket, mensagem) {
  // readyState 1 = OPEN. Mandar para um socket que está fechando
  // lança exceção, e isso acontece o tempo todo: a pessoa fecha a
  // aba no exato momento em que o broadcast sai.
  if (socket.readyState === 1) {
    socket.send(JSON.stringify(mensagem));
  }
}

/**
 * Manda a mesma mensagem para todo mundo da sala.
 *
 * Não entrega direto: publica no Redis. Todas as instâncias
 * recebem e cada uma entrega aos sockets que ela atende — é o
 * que faz a sala funcionar com mais de um servidor no ar.
 * Quem publica também recebe de volta, então existe um caminho
 * só, igual para todos.
 */
export function transmitir(codigo, mensagem) {
  transmissao.publicar(codigo, mensagem);
}

/** Manda só para um jogador, esteja ele em qual instância estiver. */
function enviarParaJogador(codigo, jogadorId, mensagem) {
  transmissao.publicar(codigo, mensagem, jogadorId);
}

/**
 * Entrega aos sockets DESTE processo. Chamada pela assinatura do
 * Redis, em todas as instâncias, para cada mensagem publicada.
 */
function entregarLocal(codigo, mensagem, alvo) {
  const conexoes = conexoesPorSala.get(codigo);
  if (!conexoes) return;

  for (const socket of conexoes) {
    // Mensagem endereçada: só quem tem aquele socket entrega.
    if (alvo && socket.jogadorId !== alvo) continue;

    // Banido: a conexão é fechada aqui, na instância que a tem — quem
    // baniu pode estar falando com outra. 1008, como toda recusa: a
    // tela não tenta reconectar e mostra o motivo.
    if (mensagem.tipo === "banido") {
      recusar(socket, "banido", MENSAGEM_BANIDO);
      continue;
    }

    enviar(socket, mensagem);
  }
}

const MENSAGEM_BANIDO = "Quem apresenta tirou você desta sala.";

function mensagemApresentadorNaSala(sala) {
  return sala.apresentadorJoga
    ? "Você é quem apresenta esta sala, e já joga por ela: responda na tela de apresentar."
    : "Você é quem apresenta esta sala. Para jogar, ligue “Eu também jogo” em Configurar sala, ou entre com outra conta.";
}

/**
 * O que as telas sabem da sala: o telão monta o painel de configurar
 * com isto, e o celular mostra o título. A senha nunca vai, só se há
 * uma.
 */
export function resumoDaSala(sala) {
  return {
    codigo: sala.codigo,
    titulo: sala.titulo,
    fase: sala.fase,
    quizId: sala.quizId,
    noCatalogo: sala.noCatalogo,
    quantidade: sala.quantidade,
    segundos: sala.segundos,
    disponiveis: sala.disponiveis,
    // Quantas vão de fato para a partida.
    perguntas: sala.quantidade ?? sala.disponiveis,
    publica: sala.publica,
    temSenha: Boolean(sala.senhaHash),
    limite: sala.limite,
    apresentadorJoga: sala.apresentadorJoga,
    // Quiz montado na hora: não é salvo, e a partida não grava nada.
    temporario: sala.temporario
  };
}

/**
 * Avisa a sala que quem apresenta mudou alguma coisa nela. Chamada
 * pela rota que muda a sala (PATCH /api/salas/:codigo).
 */
export async function anunciarMudancaNaSala(codigo) {
  const sala = await salas.ler(codigo);
  if (sala) transmitir(codigo, { tipo: "sala-atualizada", sala: resumoDaSala(sala) });
}

async function transmitirJogadores(codigo) {
  transmitir(codigo, {
    tipo: "jogadores",
    jogadores: await jogadoresComRosto(codigo)
  });
}

/**
 * A lista da sala com o rosto de cada um, como o autor no catálogo:
 * quem joga com conta leva a foto, a cor e o id do perfil (a tela
 * abre o cartãozinho dele). Quem joga sem conta — ou escolheu
 * aparecer como anônimo — leva só o apelido.
 *
 * Banco fora do ar não derruba a lista: vai sem os rostos.
 */
async function jogadoresComRosto(codigo) {
  const [jogadores, contas] = await Promise.all([salas.listarJogadores(codigo), salas.lerContas(codigo)]);
  const ids = [...new Set(Object.values(contas))];
  if (ids.length === 0) return jogadores;

  try {
    const { rows } = await pool.query(
      `SELECT u.id, u.cor, u.anonimo,
              (SELECT '/api/usuarios/' || f.usuario_id || '/foto?v=' || floor(extract(epoch FROM f.enviada_em))::bigint
                 FROM fotos_perfil f WHERE f.usuario_id = u.id) AS foto
         FROM usuarios u WHERE u.id = ANY($1)`,
      [ids]
    );
    const porId = new Map(rows.map((r) => [r.id, r]));
    return jogadores.map((jogador) => {
      const conta = porId.get(contas[jogador.id]);
      if (!conta || conta.anonimo) return jogador;
      return { ...jogador, usuarioId: conta.id, foto: conta.foto, cor: conta.cor };
    });
  } catch (erro) {
    console.error("Não consegui ler os perfis da sala", codigo, erro.message);
    return jogadores;
  }
}

function recusar(socket, codigo, mensagem) {
  enviar(socket, { tipo: "erro", codigo, mensagem });

  // 1008 = "policy violation", o código padrão para "sua
  // requisição é válida mas eu não vou atender". Fechar com um
  // código explicando o motivo é a diferença entre o cliente
  // conseguir mostrar uma mensagem útil e só ver "desconectado".
  socket.close(1008, codigo);
}

// ------------------------------------------------------------
// Validação de apelido
// ------------------------------------------------------------
function validarApelido(apelido) {
  if (typeof apelido !== "string") return "Informe um apelido";

  const limpo = apelido.trim();

  if (limpo.length < 2) return "O apelido precisa de pelo menos 2 letras";
  if (limpo.length > 20) return "O apelido é longo demais";

  return null;
}

// ------------------------------------------------------------
// O servidor
// ------------------------------------------------------------

/**
 * Pendura o WebSocket num servidor HTTP já existente.
 *
 * Usamos `noServer: true` e tratamos o "upgrade" na mão porque é
 * aí — antes de aceitar a conexão — que dá para recusar quem não
 * deveria entrar. Depois do upgrade aceito, recusar já custou uma
 * conexão aberta.
 */
export function pendurarWebSocket(servidorHttp) {
  const wss = new WebSocketServer({ noServer: true });

  // Liga a assinatura do Redis. A partir daqui, tudo que qualquer
  // instância publicar chega aqui e é entregue aos sockets locais.
  transmissao.iniciar(entregarLocal).catch((erro) => {
    console.error("Não foi possível assinar a transmissão:", erro.message);
  });

  servidorHttp.on("upgrade", async (requisicao, socket, cabeca) => {
    const url = new URL(requisicao.url, "http://localhost");

    if (url.pathname !== "/ws") {
      socket.destroy();
      return;
    }

    // O navegador NÃO aplica a política de mesma origem a
    // WebSocket — qualquer site consegue abrir uma conexão com a
    // sua API. Como o cookie de sessão vai junto no handshake,
    // sem esta checagem um site qualquer poderia abrir uma
    // conexão autenticada como você. Conferir a origem é a defesa.
    //
    // Sem cabeçalho Origin = não é navegador (script, teste, app
    // nativo). Esses não carregam cookie de ninguém, então não há
    // sessão para roubar.
    if (requisicao.headers.origin && !origemPermitida(requisicao)) {
      socket.destroy();
      return;
    }

    // Cookies vêm no handshake como em qualquer requisição HTTP.
    // É assim que o apresentador se identifica sem precisar
    // mandar o token numa mensagem.
    const usuarioId = await lerUsuarioDoCookie(requisicao.headers.cookie);

    wss.handleUpgrade(requisicao, socket, cabeca, (ws) => {
      ws.usuarioId = usuarioId; // null para quem não está logado
      ws.ip = ipDe(requisicao); // para limitar tentativas de senha de sala
      wss.emit("connection", ws, requisicao);
    });
  });

  wss.on("connection", (socket) => {
    socket.estaVivo = true;
    socket.sala = null;
    socket.jogadorId = null;
    socket.papel = null;

    // pong é a resposta automática do navegador ao nosso ping.
    // Não precisamos fazer nada além de anotar que ele respondeu.
    socket.on("pong", () => {
      socket.estaVivo = true;
    });

    socket.on("message", async (dados) => {
      let mensagem;

      try {
        mensagem = JSON.parse(dados);
      } catch {
        // Diferente de HTTP, aqui não existe "400 Bad Request"
        // automático: tudo que chega é um punhado de bytes que
        // nós mesmos precisamos interpretar.
        return recusar(socket, "json-invalido", "Mensagem malformada");
      }

      try {
        await tratar(socket, mensagem);
      } catch (erro) {
        console.error("Erro tratando mensagem:", erro);
        enviar(socket, { tipo: "erro", codigo: "interno", mensagem: "Erro no servidor" });
      }
    });

    socket.on("close", async () => {
      if (!socket.sala) return;

      remover(socket.sala, socket);

      if (socket.papel === "jogador") {
        // Cair não é sair: durante a partida a pessoa continua na
        // sala, só marcada como desconectada. É o que permite ela
        // voltar com a pontuação intacta.
        //
        // A não ser que ela tenha acabado de virar quem apresenta: o
        // celular trocou a tela de jogar pela de apresentar, e quem
        // cuida da presença dela agora é essa outra conexão.
        const sala = await salas.ler(socket.sala);
        if (sala?.jogadorDoApresentador !== socket.jogadorId) {
          await salas.marcarOffline(socket.sala, socket.jogadorId);
          await transmitirJogadores(socket.sala);
        }
      }

      if (socket.papel === "apresentador") {
        // Se ele também joga, cai como jogador: na espera sai da lista,
        // com a partida andando fica (apagado), como qualquer um.
        if (socket.jogadorId && (await salas.ler(socket.sala))?.apresentadorJoga) {
          await salas.marcarOffline(socket.sala, socket.jogadorId);
          await transmitirJogadores(socket.sala);
        }

        // O apresentador cair NÃO encerra a sala na hora.
        //
        // Antes encerrava, e isso tornava o sistema frágil de um
        // jeito difícil de diagnosticar: qualquer piscada de rede,
        // um restart do servidor em desenvolvimento ou o celular
        // trocando de aba derrubava 40 pessoas — ou, pior, deixava
        // a tela dele congelada sem aviso enquanto a sala seguia.
        //
        // Agora ele tem uma janela para voltar. Quem reaparece
        // dentro dela reassume a sala e nada se perde. Quem não
        // volta passa a sala para o próximo (ver passarAdiante).
        await salas.marcarApresentadorAusente(socket.sala);
        agendarEncerramento(socket.sala);
      }
    });

    socket.on("error", (erro) => {
      console.error("Erro no socket:", erro.message);
    });
  });

  // ------------------------------------------------------------
  // Batimento cardíaco
  //
  // Uma conexão TCP pode morrer sem avisar ninguém: o celular
  // entra no elevador, o wi-fi cai, o notebook dorme. Para o
  // servidor, o socket continua "aberto" — e o jogador fica
  // eternamente na lista de presentes de uma sala que ele já
  // abandonou.
  //
  // A cada 30 segundos mandamos um ping. Quem não respondeu o
  // ping anterior é dado como morto e desconectado.
  // ------------------------------------------------------------
  const batimento = setInterval(() => {
    for (const socket of wss.clients) {
      if (socket.estaVivo === false) {
        socket.terminate(); // terminate, não close: não há ninguém do outro lado para negociar
        continue;
      }

      socket.estaVivo = false;
      socket.ping();
    }
  }, 30_000);

  // Sem isto, o intervalo segura o processo vivo para sempre e os
  // testes travam depois de passar.
  wss.on("close", () => {
    clearInterval(batimento);
    transmissao.fechar().catch(() => {});
  });

  return wss;
}

/**
 * A conexão veio de um lugar que podemos confiar?
 *
 * Duas origens valem:
 *
 *   1. A MESMA do servidor. As telas são servidas pela própria
 *      API, então o navegador abre o WebSocket para a casa dele
 *      mesmo — e isso vale tanto em localhost:3003 quanto em
 *      192.168.0.10:3003, que é como o celular vai acessar na
 *      rede local. Comparar com um endereço fixo quebraria esse
 *      caso.
 *
 *   2. A do painel React (ORIGEM_PAINEL), que na fase 5 roda numa
 *      porta separada durante o desenvolvimento.
 */
function origemPermitida(requisicao) {
  const origem = requisicao.headers.origin;

  // O cabeçalho Host diz por qual endereço ESTE servidor foi
  // alcançado. Se a origem bate com ele, é a própria página.
  const host = requisicao.headers.host;
  if (host && (origem === `http://${host}` || origem === `https://${host}`)) {
    return true;
  }

  return origem === (process.env.ORIGEM_PAINEL || "http://localhost:5175");
}

/** Lê o cookie de sessão do handshake. Devolve o id ou null. */
async function lerUsuarioDoCookie(cabecalhoCookie) {
  if (!cabecalhoCookie) return null;

  // O cabeçalho vem como "a=1; b=2; quiz_sessao=xyz". Aqui não
  // temos o cookie-parser do Express, então separamos na mão.
  for (const parte of cabecalhoCookie.split(";")) {
    const [nome, ...resto] = parte.trim().split("=");
    if (nome === NOME_COOKIE) {
      return await lerSessao(resto.join("="));
    }
  }

  return null;
}

// ------------------------------------------------------------
// As mensagens
// ------------------------------------------------------------
async function tratar(socket, mensagem) {
  switch (mensagem?.tipo) {
    case "apresentar":
      return apresentar(socket, mensagem);
    case "entrar":
      return entrar(socket, mensagem);
    case "comecar":
      return comecar(socket);
    case "responder":
      return responder(socket, mensagem);
    case "nova-partida":
      return novaPartida(socket);
    case "banir":
      return banir(socket, mensagem);
    case "desbanir":
      return desbanir(socket, mensagem);
    case "deixar-sala":
      return deixarSala(socket);
    case "avaliar":
      return avaliar(socket, mensagem);
    default:
      return recusar(socket, "tipo-desconhecido", "Não entendi essa mensagem");
  }
}

/**
 * Quem apresenta assume a sala: com a conta dele (o cookie), ou — sem
 * conta — com a chave que a tela recebeu ao abrir (ou herdar) a sala.
 */
async function apresentar(socket, { codigo: bruto, chave }) {
  if (socket.sala) return recusar(socket, "ja-entrou", "Esta conexão já está numa sala");

  const codigo = normalizarCodigo(bruto);
  if (!codigo) return recusar(socket, "codigo-invalido", "Código inválido");

  const sala = await salas.ler(codigo);
  if (!sala) return recusar(socket, "sala-inexistente", "Sala não encontrada");

  // A sessão veio do cookie no handshake; a chave, da tela. Sem uma
  // das duas, não assume a sala de ninguém — inclusive quem
  // apresentava e saiu: a sala passou para outra pessoa, e a chave
  // dele deixou de valer.
  const pelaConta = Boolean(socket.usuarioId) && socket.usuarioId === sala.apresentadorId;
  const pelaChave = salas.conferirChave(chave, sala.chaveApresentador);
  if (!pelaConta && !pelaChave) {
    return recusar(socket, "nao-autorizado", "Esta sala é apresentada por outra pessoa.");
  }

  socket.sala = codigo;
  socket.papel = "apresentador";
  // O id com que ele joga, se jogar: é para ele que vão o "sua-resposta"
  // e a confirmação de cada resposta, como para qualquer jogador.
  socket.jogadorId = await salas.jogadorDoApresentador(codigo);
  registrar(codigo, socket);

  // Ele voltou (ou chegou pela primeira vez): cancela o
  // encerramento que estava agendado e limpa a marca de ausência.
  cancelarEncerramento(codigo);
  await salas.marcarApresentadorPresente(codigo);

  // O servidor reiniciou com a partida andando: o relógio dela (fechar
  // a pergunta, avançar do resultado) morreu junto. A partida anda
  // sozinha, então é aqui que ele volta.
  await retomarCronometro(codigo);

  const novo = sala.apresentadorJoga ? await colocarApresentadorNaLista(sala, socket.jogadorId) : false;

  enviar(socket, {
    tipo: "bem-vindo",
    papel: "apresentador",
    sala: resumoDaSala(sala),
    voce: { id: socket.jogadorId },
    jogadores: await jogadoresComRosto(codigo),
    placar: await salas.lerPlacar(codigo),
    banidos: await salas.listarBanidos(codigo)
  });

  if (sala.apresentadorJoga) await transmitirJogadores(codigo);

  // Voltou (recarregou o telão, ou acabou de receber a sala) com a
  // partida andando: a pergunta no ar (com a escolha que já tinha
  // feito, se joga) ou o resultado — senão o telão ficaria parado na
  // espera enquanto a partida segue.
  for (const mensagem of await partida.situacaoParaQuemVolta(codigo, socket.jogadorId, { novo })) {
    enviar(socket, mensagem);
  }
}

/**
 * Põe quem apresenta na lista de quem joga, com o nome da conta (com
 * número, se alguém na sala já usa esse nome). Quem já estava — caiu e
 * voltou — fica com o nome que tinha. Devolve true se entrou agora.
 */
async function colocarApresentadorNaLista(sala, jogadorId) {
  const jogadores = await salas.listarJogadores(sala.codigo);
  const jaEstava = jogadores.find((j) => j.id === jogadorId);

  const daConta = sala.apresentadorId ? await nomeDaConta(sala.apresentadorId) : null;
  const nome = jaEstava?.apelido ?? nomeLivre(daConta ?? sala.apresentadorApelido ?? "Apresentador", jogadores);

  await salas.colocarApresentador(sala.codigo, jogadorId, nome);
  // Sem conta, o resultado fica sem conta — como o de qualquer jogador sem conta.
  if (sala.apresentadorId) await salas.vincularConta(sala.codigo, jogadorId, sala.apresentadorId);
  return !jaEstava;
}

/**
 * Quem apresenta ligou ou desligou "eu também jogo" pelo painel (PATCH
 * /api/salas/:codigo, só entre uma partida e outra): entra na lista ou
 * sai dela. Chamada pela rota.
 */
export async function sincronizarApresentador(codigo) {
  const sala = await salas.ler(codigo);
  if (!sala) return;

  const jogadorId = await salas.jogadorDoApresentador(codigo);
  if (sala.apresentadorJoga) await colocarApresentadorNaLista(sala, jogadorId);
  else await salas.sair(codigo, jogadorId);

  await transmitirJogadores(codigo);
}

/**
 * O nome com que uma conta aparece na sala: o da conta, cortado no
 * tamanho de apelido. Nulo se a conta sumiu (aí vale o apelido).
 */
async function nomeDaConta(usuarioId) {
  const { rows } = await pool.query("SELECT nome FROM usuarios WHERE id = $1", [usuarioId]);
  const nome = rows[0]?.nome?.trim().slice(0, 20).trim();
  return nome && !validarApelido(nome) ? nome : null;
}

/**
 * `base` se ninguém na sala usa esse nome; senão o primeiro de
 * "base 2", "base 3"... que esteja livre, cortando a base para o
 * total caber nos 20 caracteres de um apelido.
 */
function nomeLivre(base, jogadores) {
  const usados = new Set(jogadores.map((j) => j.apelido.toLowerCase()));
  if (!usados.has(base.toLowerCase())) return base;

  for (let n = 2; ; n++) {
    const sufixo = ` ${n}`;
    const candidato = base.slice(0, 20 - sufixo.length).trim() + sufixo;
    if (!usados.has(candidato.toLowerCase())) return candidato;
  }
}

/**
 * O IP de quem conectou. Atrás de proxy (CONFIAR_PROXY, como no
 * Express), vale o último endereço do X-Forwarded-For — o que o
 * proxy anotou; os anteriores, o cliente poderia inventar.
 */
function ipDe(requisicao) {
  if (process.env.CONFIAR_PROXY === "true") {
    const encaminhado = requisicao.headers["x-forwarded-for"];
    if (encaminhado) return encaminhado.split(",").at(-1).trim();
  }
  return requisicao.socket.remoteAddress ?? "desconhecido";
}

// Senha de sala errada: no máximo tantas por IP nesta janela. Sem
// isto, abrir uma conexão por tentativa adivinharia a senha no braço.
const MAX_ERROS_SENHA = 10;
const JANELA_ERROS_SENHA = 10 * 60;

async function errosDeSenha(ip) {
  return Number((await redis.get(`limite:senha-sala-ws:${ip}`)) ?? 0);
}

async function anotarErroDeSenha(ip) {
  const chave = `limite:senha-sala-ws:${ip}`;
  await redis.multi().incr(chave).expire(chave, JANELA_ERROS_SENHA, "NX").exec();
}

/**
 * Um jogador entra com código e apelido.
 *
 * Quem está LOGADO não escolhe apelido: entra com o nome da conta,
 * que é o mesmo do ranking e do perfil. O nome vem do banco, pela
 * conta do cookie — o apelido que o cliente mandar é ignorado.
 * Quem entra sem conta continua com o apelido digitado.
 *
 * E quem apresenta a sala não entra nela como jogador: está vendo
 * as respostas no telão.
 *
 * O `jogadorId` opcional é a retomada: quando a conexão cai e o
 * navegador reconecta sozinho, ele manda de volta o id que
 * recebeu antes. Sem isso, a reconexão seria recusada por
 * "apelido em uso" — pelo próprio jogador que acabou de cair.
 */
async function entrar(socket, { codigo: bruto, apelido, jogadorId: anterior, senha }) {
  if (socket.sala) return recusar(socket, "ja-entrou", "Esta conexão já está numa sala");

  const codigo = normalizarCodigo(bruto);
  if (!codigo) return recusar(socket, "codigo-invalido", "Código inválido");

  const salaAntes = await salas.ler(codigo);
  if (!salaAntes) return recusar(socket, "sala-inexistente", "Sala não encontrada");

  // Quem apresenta tinha sumido e o servidor reiniciou no meio da
  // espera: o relógio que passa a sala adiante morreu junto. Religa,
  // com o que sobra da janela.
  if (salaAntes.apresentadorAusenteDesde && !encerramentosAgendados.has(codigo)) {
    agendarEncerramento(codigo, TOLERANCIA_APRESENTADOR_MS - (Date.now() - Number(salaAntes.apresentadorAusenteDesde)));
  }

  // Quem apresenta joga pela tela de apresentar (se escolheu jogar), e
  // não por outra aba com a mesma conta: seriam dois lugares no placar.
  if (socket.usuarioId && socket.usuarioId === salaAntes.apresentadorId) {
    return recusar(socket, "apresentador-na-sala", mensagemApresentadorNaSala(salaAntes));
  }

  const daConta = socket.usuarioId ? await nomeDaConta(socket.usuarioId) : null;
  const nome = daConta ?? apelido;

  const erroApelido = validarApelido(nome);
  if (erroApelido) return recusar(socket, "apelido-invalido", erroApelido);

  let limpo = nome.trim();

  // Banido por quem apresenta: não volta, nem pela retomada (o id da
  // aba), nem pela conta, nem — sem conta — com o mesmo apelido. Antes
  // da senha, para quem foi banido não gastar as tentativas dela.
  const banido = await salas.estaBanido(codigo, {
    jogadorId: typeof anterior === "string" ? anterior : null,
    usuarioId: socket.usuarioId,
    apelido: daConta ? null : limpo
  });
  if (banido) return recusar(socket, "banido", MENSAGEM_BANIDO);

  const jogadores = await salas.listarJogadores(codigo);

  // Reaproveita o id anterior só se ele for mesmo daquele apelido
  // naquela sala — aceitar qualquer id que o cliente mandasse
  // deixaria alguém assumir a pontuação de outro jogador.
  let jaEstava = anterior
    ? jogadores.find((j) => j.id === anterior && j.apelido.toLowerCase() === limpo.toLowerCase())
    : null;

  // Com conta, a própria conta prova quem é: a mesma pessoa abrindo
  // de outro aparelho (ou depois de fechar a aba) volta ao MESMO
  // lugar, com os pontos, em vez de ser recusada por "nome em uso".
  if (!jaEstava && socket.usuarioId) {
    const contas = await salas.lerContas(codigo);
    const meu = Object.entries(contas).find(([, conta]) => conta === socket.usuarioId)?.[0];
    jaEstava = meu ? jogadores.find((j) => j.id === meu) : null;
  }

  // Na sala de espera, quem fecha a aba sai da lista — às vezes um
  // instante antes de a reconexão chegar. O id antigo (um UUID que só
  // a própria aba conhece) continua valendo se ninguém o ocupa agora.
  const idLivre = typeof anterior === "string" && /^[0-9a-f-]{36}$/.test(anterior) && !jogadores.some((j) => j.id === anterior);

  const jogadorId = jaEstava ? jaEstava.id : idLivre ? anterior : randomUUID();

  // Sala privada: quem chega precisa da senha — venha pelo lobby ou
  // pelo código. O código só ajuda a achar a sala. Quem já está
  // nela (caiu e voltou) não digita de novo.
  if (!salaAntes.publica && salaAntes.senhaHash && !jaEstava) {
    if ((await errosDeSenha(socket.ip)) >= MAX_ERROS_SENHA) {
      return recusar(socket, "muitas-tentativas", "Muitas tentativas de senha. Espere alguns minutos e tente de novo.");
    }
    const digitada = typeof senha === "string" ? senha.trim() : "";
    if (!digitada) {
      return recusar(socket, "senha-necessaria", "Esta sala é privada: digite a senha que o organizador passou.");
    }
    if (!(await conferirSenha(digitada, salaAntes.senhaHash))) {
      await anotarErroDeSenha(socket.ip);
      return recusar(socket, "senha-incorreta", "Senha incorreta");
    }
  }

  // Nome repetido na sala, para quem entra COM CONTA. O nome da conta
  // não é escolha da pessoa (não dá para "tentar outro"), então em vez
  // de recusar ela ganha um número: "Caio", "Caio 2", "Caio 3". Acontece
  // quando alguém sem conta já escolheu esse apelido, ou com duas contas
  // de mesmo nome. Quem volta ao próprio lugar mantém o nome que tinha.
  // Sem conta, continua a recusa: aí basta escolher outro apelido.
  if (jaEstava) {
    limpo = jaEstava.apelido;
  } else if (daConta) {
    limpo = nomeLivre(limpo, jogadores.filter((j) => j.id !== jogadorId));
  }

  const resultado = await salas.entrar(codigo, { jogadorId, apelido: limpo });

  if (!resultado.ok) {
    const mensagens = {
      "sala-inexistente": "Sala não encontrada",
      "sala-cheia": "Esta sala está cheia",
      "apelido-em-uso": daConta
        ? `Já tem alguém chamado ${limpo} na sala`
        : "Já tem alguém com esse apelido na sala"
    };
    return recusar(socket, resultado.motivo, mensagens[resultado.motivo]);
  }

  socket.sala = codigo;
  socket.papel = "jogador";
  socket.jogadorId = jogadorId;
  registrar(codigo, socket);

  // Entrou logado? Os pontos desta partida passam a contar no
  // ranking do dia. A identidade vem do cookie lido no handshake,
  // nunca de algo que o cliente mande na mensagem — senão bastaria
  // dizer "sou o usuário 7" para pontuar no nome dele.
  if (socket.usuarioId) await salas.vincularConta(codigo, jogadorId, socket.usuarioId);

  const sala = await salas.ler(codigo);

  enviar(socket, {
    tipo: "bem-vindo",
    papel: "jogador",
    // O quiz vai junto para a tela final oferecer "Denunciar este
    // quiz" — quem joga é quem mais vê o conteúdo de perto.
    sala: resumoDaSala(sala),
    voce: { id: jogadorId, apelido: limpo, retomou: Boolean(jaEstava || idLivre), comConta: Boolean(daConta) }
  });

  // Todo mundo (inclusive quem acabou de entrar) recebe a lista
  // nova. Mandar a lista inteira, e não "fulano entrou", é o que
  // garante que a tela de todos converge para o mesmo estado —
  // quem perdeu uma mensagem no meio se corrige sozinho.
  await transmitirJogadores(codigo);

  // Mesma retomada de quando quem apresenta volta: depois de um restart,
  // quem reconecta primeiro religa o relógio da partida.
  await retomarCronometro(codigo);

  // Partida andando: a pergunta no ar (com o tempo que sobra) ou o
  // resultado na tela. Quem volta continua de onde estava; quem chega
  // agora assiste à pergunta no ar e joga a partir da próxima.
  const novo = !jaEstava;
  for (const mensagem of await partida.situacaoParaQuemVolta(codigo, jogadorId, { novo })) {
    enviar(socket, mensagem);
  }
}

// ============================================================
// Tolerância para o apresentador voltar
//
// Quem conduz a partida pode recarregar a página, trocar de rede
// ou sofrer um restart do servidor em desenvolvimento. Nada disso
// deveria derrubar a sala inteira.
// ============================================================

// Quanto quem apresenta tem para voltar (recarregar o telão, a rede
// piscar) antes de a sala passar para outra pessoa. Nos testes é
// curta (ver ambiente-teste.js).
const TOLERANCIA_APRESENTADOR_MS = Number(process.env.TOLERANCIA_APRESENTADOR_MS) || 30_000;

const encerramentosAgendados = new Map(); // codigo -> timeout

function agendarEncerramento(codigo, esperaMs = TOLERANCIA_APRESENTADOR_MS) {
  cancelarEncerramento(codigo);

  // unref(): este temporizador não deve segurar o processo vivo.
  // Sem ele, a suíte de testes passa e depois fica 90 segundos
  // pendurada esperando um encerramento que não interessa a
  // ninguém — e no CI isso vira um job travado.
  const agendado = setTimeout(async () => {
      encerramentosAgendados.delete(codigo);

      // Confere se ele realmente não voltou. Entre o agendamento e
      // agora, uma reconexão pode ter acontecido — e encerrar a
      // sala por causa de um temporizador velho seria o bug que
      // estamos justamente consertando.
      // Um relógio não tem quem receba o erro: ele fica no log, em
      // vez de virar uma rejeição solta (que derruba o processo).
      try {
        const sala = await salas.ler(codigo);
        if (!sala || !sala.apresentadorAusenteDesde) return;

        await passarAdiante(codigo);
      } catch (erro) {
        console.error("Não consegui passar a sala adiante", codigo, erro.message);
      }
  }, Math.max(0, esperaMs));

  agendado.unref();
  encerramentosAgendados.set(codigo, agendado);
}

/**
 * Quem apresenta saiu (ou sumiu e não voltou): a sala passa para quem
 * chegou primeiro entre os jogadores conectados. Sem ninguém, a sala
 * fecha — como era antes.
 *
 * Quem recebe a sala continua jogando, com os mesmos pontos: a tela
 * dele troca a de jogar pela de apresentar, que se identifica com a
 * chave nova que vai só para ele (tenha conta ou não). Se ela não se
 * conectar a tempo, a sala passa adiante de novo.
 */
async function passarAdiante(codigo) {
  const sala = await salas.ler(codigo);
  if (!sala) return;

  // Quem sai (ou quem recebeu a sala e não apareceu) não está mais
  // na sala como jogador conectado, e não pode recebê-la de volta.
  const quemSai = sala.jogadorDoApresentador;
  if (quemSai) await salas.marcarOffline(codigo, quemSai);

  const sucessor = await salas.escolherSucessor(codigo, quemSai ? [quemSai] : []);

  if (!sucessor) {
    transmitir(codigo, { tipo: "sala-encerrada" });
    partida.esquecerCronometro(codigo);
    await salas.encerrar(codigo);
    return;
  }

  const { chave, hash } = salas.novaChave();
  await salas.transferirApresentacao(codigo, sucessor, hash);
  agendarEncerramento(codigo);

  enviarParaJogador(codigo, sucessor.jogadorId, { tipo: "voce-apresenta", codigo, chave });
  await anunciarMudancaNaSala(codigo);
  await transmitirJogadores(codigo);
}

/**
 * Quem apresenta sai de propósito ("Voltar ao início"): a sala passa
 * adiante na hora, sem esperar a janela de quem só caiu.
 */
async function deixarSala(socket) {
  if (!exigirApresentador(socket)) return;

  const codigo = socket.sala;

  // Esta conexão deixa de ser de quem apresenta: quando fechar, não
  // marca ausência nem agenda nada.
  remover(codigo, socket);
  socket.sala = null;
  socket.papel = null;
  cancelarEncerramento(codigo);

  await passarAdiante(codigo);
  enviar(socket, { tipo: "saiu-da-sala" });
}

function cancelarEncerramento(codigo) {
  const agendado = encerramentosAgendados.get(codigo);
  if (agendado) {
    clearTimeout(agendado);
    encerramentosAgendados.delete(codigo);
  }
}

// ============================================================
// A partida
// ============================================================

/** Só o apresentador conduz. */
function exigirApresentador(socket) {
  if (socket.papel !== "apresentador" || !socket.sala) {
    recusar(socket, "nao-autorizado", "Só o apresentador pode fazer isso");
    return false;
  }
  return true;
}

/**
 * Fecha a pergunta que está no ar e conta o resultado.
 *
 * Cada um recebe o que lhe diz respeito: a sala inteira vê a
 * alternativa certa, como os votos se dividiram e o placar; cada
 * jogador recebe, só para si, se acertou e quanto ganhou.
 */
async function encerrarPergunta(codigo) {
  const resultado = await partida.fecharPergunta(codigo);
  if (!resultado) return;

  // O resultado PESSOAL vai primeiro, e a ordem importa: a tela
  // do jogador desenha o veredito ("acertou!") quando recebe o
  // resultado da sala, e precisa já saber o que aconteceu com
  // ELE. Na ordem inversa, a tela mostrava "você não respondeu"
  // para quem tinha acabado de pontuar.
  //
  // A tela também se corrige se a mensagem chegar depois — ordem
  // de rede não é promessa —, mas mandar na ordem certa evita o
  // pisca-pisca.
  for (const [jogadorId, meu] of resultado.porJogador) {
    enviarParaJogador(codigo, jogadorId, { tipo: "sua-resposta", ...meu });
  }

  transmitir(codigo, {
    tipo: "resultado",
    indice: resultado.indice,
    ultima: resultado.ultima,
    alternativaCorretaId: resultado.alternativaCorretaId,
    distribuicao: resultado.distribuicao,
    placar: resultado.placar,
    proximaEm: resultado.proximaEm
  });

  // A partida anda sozinha: depois da pausa do resultado, a próxima
  // pergunta (ou, depois da última, o pódio).
  partida.agendarAvanco(codigo, resultado.indice, avancar(codigo));
}

/** O passo depois do resultado: abre a pergunta `indice` (ou termina). */
function avancar(codigo) {
  return (indice) => abrirPerguntaDaSala(codigo, indice).catch((erro) => console.error(erro));
}

/** O apresentador inicia a partida. */
async function comecar(socket) {
  if (!exigirApresentador(socket)) return;

  const codigo = socket.sala;
  const sala = await salas.ler(codigo);

  if (!sala) return recusar(socket, "sala-inexistente", "Sala não encontrada");

  if (sala.fase !== "aguardando") {
    return enviar(socket, {
      tipo: "erro",
      codigo: "ja-comecou",
      mensagem: "A partida já começou"
    });
  }

  const jogadores = await salas.listarJogadores(codigo);
  if (jogadores.length === 0) {
    return enviar(socket, {
      tipo: "erro",
      codigo: "sala-vazia",
      mensagem: "Espere alguém entrar antes de começar"
    });
  }

  // As perguntas são copiadas para o Redis AGORA, uma vez. Daqui
  // para a frente o Postgres sai do caminho do jogo — e editar o
  // quiz no meio da partida deixa de afetar quem está jogando.
  // O quiz montado na hora (sem conta) mora com a sala, não no banco.
  const todas = sala.temporario
    ? await salas.lerQuizTemporario(codigo)
    : await partida.carregarPerguntas(sala.quizId);
  if (!todas?.length) {
    return enviar(socket, { tipo: "erro", codigo: "sem-perguntas", mensagem: "Este quiz não está mais disponível" });
  }
  const perguntas = partida.montarPartida(todas, sala);
  await salas.guardarPerguntas(codigo, perguntas);

  await abrirPerguntaDaSala(codigo, 0);
}

/** Religa o relógio da partida (fechar a pergunta, avançar do resultado), se este processo o perdeu. */
function retomarCronometro(codigo) {
  return partida.retomarCronometro(codigo, {
    aoFechar: () => encerrarPergunta(codigo).catch((erro) => console.error(erro)),
    aoAvancar: avancar(codigo)
  });
}

async function abrirPerguntaDaSala(codigo, indice) {
  const aberta = await partida.abrirPergunta(codigo, indice, {
    transmitir: (mensagem) => transmitir(codigo, mensagem),
    aoFechar: () => encerrarPergunta(codigo).catch((erro) => console.error(erro))
  });

  // Não há pergunta neste índice: a partida acabou.
  if (!aberta) await terminarPartida(codigo);
}

/**
 * O fim da partida: passou da última pergunta. (Não há "encerrar antes":
 * com os pontos medidos pelo tempo, quem apresenta — e às vezes joga —
 * não pode cortar a partida no meio, nem quando estiver na frente.)
 */
async function terminarPartida(codigo) {
  await salas.mudarFase(codigo, "encerrada");
  const placar = await salas.lerPlacar(codigo);
  const sala = await salas.ler(codigo);
  const chave = salas.chaveDaPartida(sala);

  // Grava ANTES de anunciar o fim: a tela final oferece as
  // estrelas de avaliação, e a avaliação exige o resultado
  // gravado. Na ordem inversa, quem clicasse rápido receberia
  // "a partida não terminou" de uma partida que terminou.
  //
  // Se o banco falhar, a partida termina mesmo assim. Perder o
  // ranking de uma partida é ruim; travar 30 pessoas numa tela
  // sem fim é pior.
  //
  // Quiz montado na hora, sem conta: nada se grava — nem o quiz, nem a
  // partida, nem ranking ou estrelas. Ele só existe enquanto a sala.
  try {
    if (!sala.temporario) {
      const contas = await salas.lerContas(codigo);
      await partida.gravarResultados(chave, sala.quizId, placar, contas);
      await salas.marcarUltimaPartida(codigo, chave);
    }
  } catch (erro) {
    console.error("Não consegui gravar o resultado da partida", codigo, erro);
  }

  transmitir(codigo, { tipo: "fim", placar });

  // A sala não acaba com a partida: volta para a espera. As telas
  // continuam no pódio (a mensagem acima já levou o placar), o lobby
  // passa a mostrá-la "na espera", quem chega cai na sala de espera,
  // e quem apresenta pode começar outra com quem ficou.
  await salas.voltarParaEspera(codigo);
  await transmitirJogadores(codigo);
}

/**
 * Quem apresenta leva todo mundo do pódio de volta à sala de espera,
 * para começar outra partida na mesma sala.
 */
async function novaPartida(socket) {
  if (!exigirApresentador(socket)) return;

  const sala = await salas.ler(socket.sala);
  if (!sala) return recusar(socket, "sala-inexistente", "Sala não encontrada");
  if (sala.fase !== "aguardando") {
    return enviar(socket, { tipo: "erro", codigo: "partida-andando", mensagem: "A partida ainda está em andamento" });
  }

  transmitir(socket.sala, { tipo: "sala-de-espera" });
  await transmitirJogadores(socket.sala);
}

/** Um jogador responde. */
async function responder(socket, { alternativaId }) {
  // Quem apresenta responde pela mesma conexão, se escolheu jogar.
  const apresentadorQueJoga = socket.papel === "apresentador" && socket.jogadorId &&
    (await salas.ler(socket.sala))?.apresentadorJoga;

  if ((socket.papel !== "jogador" && !apresentadorQueJoga) || !socket.sala) {
    return recusar(socket, "nao-autorizado", "Entre na sala primeiro");
  }

  const resultado = await partida.responder(socket.sala, socket.jogadorId, alternativaId);

  if (!resultado.aceita) {
    const mensagens = {
      "nao-ha-pergunta-aberta": "Não há pergunta aberta agora",
      "alternativa-invalida": "Alternativa inválida",
      "tempo-esgotado": "O tempo acabou",
      "ja-respondeu": "Você já respondeu esta pergunta",
      espectador: "Você chegou no meio desta pergunta: a próxima é sua"
    };

    // Erro de regra do jogo não derruba a conexão: a pessoa segue
    // na partida, só não valeu aquela tentativa.
    return enviar(socket, {
      tipo: "erro",
      codigo: resultado.motivo,
      mensagem: mensagens[resultado.motivo] ?? "Resposta recusada"
    });
  }

  // Confirmação de recebimento — e NÃO se acertou. Saber na hora
  // permitiria avisar o colega do lado. Vai junto qual ficou valendo,
  // para a tela marcar a escolha certa depois de uma troca.
  enviar(socket, { tipo: "resposta-recebida", alternativaId });

  // Trocou de resposta: o número de quem respondeu não muda.
  if (resultado.trocou) return;

  await contarQuemRespondeu(socket.sala);
}

/**
 * Conta quem já respondeu à pergunta no ar e avisa a sala. Roda a cada
 * primeira resposta e quando alguém é banido no meio da pergunta (a
 * conta muda dos dois lados: sai a pessoa e sai a resposta dela).
 */
async function contarQuemRespondeu(codigo) {
  const quantos = await partida.contarRespostas(codigo);
  // Quem chegou no meio desta pergunta só assiste: não entra na conta.
  const total = await partida.quantosRespondem(codigo);

  // Todo mundo já respondeu: não faz sentido esperar o cronômetro
  // inteiro. Mas a pergunta só fecha depois de uma folga curta — quem
  // respondeu por último também tem o direito de trocar. Sala vazia
  // (baniram todo mundo) não é "todos responderam": o tempo corre.
  let fechaEmMs = null;
  if (total > 0 && quantos >= total) {
    fechaEmMs = await partida.fecharEmBreve(codigo, () =>
      encerrarPergunta(codigo).catch((erro) => console.error(erro))
    );
  }

  // O telão mostra o contador; os celulares mostram "3 de 5 já
  // responderam". A mensagem vai para a sala inteira: ela precisa
  // atravessar as instâncias, e não é segredo. `fechaEm` (segundos)
  // só vem quando todo mundo respondeu: as telas encurtam o
  // cronômetro para ele.
  transmitir(codigo, {
    tipo: "respondeu",
    quantos,
    total,
    ...(fechaEmMs !== null && { fechaEm: Math.ceil(fechaEmMs / 1000) })
  });
}

/**
 * Quem apresenta tira alguém da sala — o apelido ofensivo no telão, a
 * pessoa que não devia estar ali. Vale em qualquer fase: na espera, no
 * meio da pergunta, no pódio. E não tem volta nesta sala (a não ser
 * que quem apresenta desfaça, ver desbanir).
 */
async function banir(socket, { jogadorId }) {
  if (!exigirApresentador(socket)) return;

  const codigo = socket.sala;

  // Quem apresenta e joga não se bane: para sair do jogo, é desligar
  // "eu também jogo".
  if (jogadorId === socket.jogadorId) {
    return enviar(socket, { tipo: "erro", codigo: "banir-a-si", mensagem: "Você não pode banir a si mesmo" });
  }

  const jogador = (await salas.listarJogadores(codigo)).find((j) => j.id === jogadorId);

  // Já saiu (ou o clique veio de uma lista velha): nada a fazer, e não
  // derruba a conexão de quem apresenta.
  if (!jogador) {
    return enviar(socket, {
      tipo: "erro",
      codigo: "jogador-inexistente",
      mensagem: "Essa pessoa já não está na sala"
    });
  }

  const contas = await salas.lerContas(codigo);
  await salas.banir(codigo, jogadorId, { apelido: jogador.apelido, usuarioId: contas[jogadorId] ?? null });

  // Fecha a conexão dela, em qualquer instância que a tenha.
  enviarParaJogador(codigo, jogadorId, { tipo: "banido" });

  await transmitirJogadores(codigo);

  // No meio da pergunta, a conta de quem respondeu mudou: talvez agora
  // todo mundo que sobrou já tenha respondido.
  const { fase } = await salas.lerPerguntaAberta(codigo);
  if (fase === "pergunta") await contarQuemRespondeu(codigo);

  enviar(socket, { tipo: "banidos", banidos: await salas.listarBanidos(codigo) });
}

/** Quem apresenta desfaz um banimento: a pessoa pode entrar de novo. */
async function desbanir(socket, { jogadorId }) {
  if (!exigirApresentador(socket)) return;

  if (typeof jogadorId === "string") await salas.desbanir(socket.sala, jogadorId);
  enviar(socket, { tipo: "banidos", banidos: await salas.listarBanidos(socket.sala) });
}

/** Um jogador dá nota ao quiz, depois do fim da partida. */
async function avaliar(socket, { nota }) {
  if (socket.papel !== "jogador" || !socket.sala) {
    return recusar(socket, "nao-autorizado", "Entre na sala primeiro");
  }

  // As estrelas avaliam a última partida terminada nesta sala.
  const sala = await salas.ler(socket.sala);
  const resultado = await partida.avaliar(sala?.ultimaPartida ?? socket.sala, socket.jogadorId, nota);

  if (!resultado.aceita) {
    const mensagens = {
      "nota-invalida": "A nota vai de 1 a 5",
      "partida-nao-terminou": "Dá para avaliar quando a partida terminar"
    };

    // Como as recusas de resposta: não derruba a conexão.
    return enviar(socket, {
      tipo: "erro",
      codigo: resultado.motivo,
      mensagem: mensagens[resultado.motivo] ?? "Avaliação recusada"
    });
  }

  enviar(socket, { tipo: "avaliacao-recebida", nota: resultado.nota });
}
