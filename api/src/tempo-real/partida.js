// ============================================================
// A partida
//
// Esta é a parte do projeto em que o tempo real deixa de ser
// enfeite. Três regras mandam em tudo que está aqui:
//
//   1. QUEM É DONO DO TEMPO É O SERVIDOR.
//      O navegador mostra um cronômetro, mas ele é só desenho. A
//      hora em que a pergunta abriu fica no Redis, e é contra ela
//      que cada resposta é medida. Se o cronômetro do cliente
//      mandasse, bastaria adiantar o relógio para ganhar.
//
//   2. A RESPOSTA CERTA NÃO SAI DO SERVIDOR ANTES DA HORA.
//      A pergunta é transmitida sem dizer qual alternativa é a
//      correta. Mandar e "esconder na tela" seria entregar o
//      gabarito para quem abrir o inspetor do navegador.
//
//   3. DÁ PARA TROCAR DE RESPOSTA ATÉ A PERGUNTA FECHAR.
//      Vale a última escolha, e o tempo dela para os pontos de
//      velocidade. Trocar não ensina nada: se acertou, só se sabe
//      quando a pergunta fecha — para todo mundo ao mesmo tempo.
//      Quando todo mundo já respondeu, a pergunta ainda fica aberta
//      uma folga curta (fecharEmBreve): sem ela, quem respondia por
//      último fechava a pergunta no clique e nunca podia trocar.
//
// A PARTIDA ANDA SOZINHA. A pergunta fecha quando o tempo acaba
// (ou um pouco depois de todo mundo responder); o resultado fica na
// tela por ritmo.pausaResultadoMs e a próxima abre — depois da
// última, o pódio. Quem apresenta não fecha, não avança e não
// encerra: os pontos dependem do tempo de cada um.
//
// Os dois relógios (fechar a pergunta, avançar do resultado) são
// setTimeout deste processo, e um restart do servidor os perde. Quem
// os religa é o próprio servidor: quando alguém volta à sala depois
// da queda, retomarCronometro lê no Redis a hora em que a pergunta
// abriu (ou fechou) e agenda o passo para o tempo que sobra.
// ============================================================

import { pool } from "../../db/pool.js";
import * as salas from "./salas.js";
import { bonusDaSequencia, pontosDoAcerto } from "./pontuacao.js";

// Folga para a viagem da resposta pela rede. Sem ela, quem
// responde no último segundo é punido pela latência, não pelo
// atraso.
const TOLERANCIA_MS = 400;

// Todo mundo respondeu: quanto a pergunta ainda fica aberta, para
// quem quiser trocar. Nos testes é curta (ver ambiente-teste.js),
// senão cada pergunta da suíte esperaria 3 segundos à toa.
export const FOLGA_TODOS_RESPONDERAM_MS =
  Number(process.env.FOLGA_TODOS_RESPONDERAM_MS) || 3000;

// Quanto o resultado fica na tela antes da próxima pergunta (ou do
// pódio). Um objeto, e não uma constante: os testes que olham o
// resultado com calma esticam a pausa só para eles (ver
// ambiente-teste.js, onde ela é curta para a suíte não esperar).
export const ritmo = {
  pausaResultadoMs: Number(process.env.PAUSA_RESULTADO_MS) || 8000
};

// Os cronômetros em andamento, um por sala. Vivem no processo
// porque são setTimeout — ver a limitação no topo do arquivo.
const cronometros = new Map();

function cancelarCronometro(codigo) {
  const cronometro = cronometros.get(codigo);
  if (cronometro) {
    clearTimeout(cronometro);
    cronometros.delete(codigo);
  }
}

/**
 * Carrega as perguntas do quiz, já no formato que a partida usa.
 *
 * Acontece uma vez, no começo. Depois disso o Postgres sai do
 * caminho: nenhuma pergunta ou resposta durante o jogo encosta
 * no banco.
 */
/**
 * Aplica a configuração da sala às perguntas do quiz.
 *
 * QUANTAS: sorteia essa quantidade entre as ativas, e depois as põe
 * de volta na ordem em que o autor escreveu. Sorteio para que duas
 * partidas de 30 minutos do mesmo quiz grande não sejam iguais;
 * ordem do autor porque ela costuma ter intenção (do fácil ao
 * difícil, de um assunto para outro).
 *
 * SEGUNDOS: o mesmo tempo para todas, sobrescrevendo o de cada uma.
 *
 * Sem configuração, devolve todas como estão — o jeito de antes.
 */
export function montarPartida(perguntas, { quantidade, segundos } = {}) {
  let escolhidas = perguntas;

  if (quantidade && quantidade < perguntas.length) {
    // Fisher-Yates nos índices: cada subconjunto tem a mesma chance.
    const indices = perguntas.map((_, i) => i);
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }
    escolhidas = indices
      .slice(0, quantidade)
      .sort((a, b) => a - b)
      .map((i) => perguntas[i]);
  }

  return segundos ? escolhidas.map((p) => ({ ...p, segundos })) : escolhidas;
}

export async function carregarPerguntas(quizId) {
  const { rows } = await pool.query(
    `SELECT p.id, p.ordem, p.enunciado, p.segundos,
            a.id AS alternativa_id, a.ordem AS alternativa_ordem,
            a.texto, a.correta
       FROM perguntas p
       JOIN alternativas a ON a.pergunta_id = p.id
      WHERE p.quiz_id = $1 AND p.ativa
      ORDER BY p.ordem, a.ordem`,
    [quizId]
  );

  const perguntas = [];
  let atual = null;

  for (const linha of rows) {
    if (!atual || atual.id !== linha.id) {
      atual = {
        id: linha.id,
        enunciado: linha.enunciado,
        segundos: linha.segundos,
        alternativas: []
      };
      perguntas.push(atual);
    }

    atual.alternativas.push({
      id: linha.alternativa_id,
      texto: linha.texto,
      correta: linha.correta
    });
  }

  return perguntas;
}

/**
 * O que é transmitido quando uma pergunta abre.
 *
 * Repare no `.map`: ele monta alternativas só com id e texto. O
 * campo `correta` fica para trás de propósito — é a regra 2 lá
 * de cima, e é uma linha de código que, esquecida, entrega o
 * gabarito para a sala inteira.
 */
function paraOsJogadores(pergunta, indice, total) {
  return {
    tipo: "pergunta",
    indice,
    total,
    enunciado: pergunta.enunciado,
    segundos: pergunta.segundos,
    alternativas: pergunta.alternativas.map((a) => ({ id: a.id, texto: a.texto }))
  };
}

/**
 * Abre a pergunta de um índice e agenda o fechamento dela.
 *
 * `transmitir` e `aoFechar` vêm de fora porque este módulo não
 * conhece WebSocket — ele cuida das regras do jogo. Quem sabe
 * falar com as telas é o servidor-ws.
 */
export async function abrirPergunta(codigo, indice, { transmitir, aoFechar }) {
  const perguntas = await salas.lerPerguntas(codigo);
  if (!perguntas || indice >= perguntas.length) return null;

  const pergunta = perguntas[indice];
  const agora = Date.now();

  await salas.abrirPergunta(codigo, indice, agora);

  transmitir(paraOsJogadores(pergunta, indice, perguntas.length));

  cancelarCronometro(codigo);

  const cronometro = setTimeout(() => {
    cronometros.delete(codigo);
    aoFechar();
  }, pergunta.segundos * 1000 + TOLERANCIA_MS);

  // unref(): o servidor já fica vivo pelas conexões abertas, e um
  // cronômetro pendurado não deve impedir um processo de terminar
  // — nos testes, isso é a diferença entre a suíte encerrar e
  // ficar presa esperando uma pergunta de 20 segundos.
  cronometro.unref();
  cronometros.set(codigo, cronometro);

  return pergunta;
}

/**
 * Todo mundo respondeu: a pergunta fecha daqui a
 * FOLGA_TODOS_RESPONDERAM_MS — ou no fim do tempo dela, se isso vier
 * antes. Devolve em quantos milissegundos ela fecha (null se não há
 * pergunta aberta).
 *
 * O cronômetro de antes dá lugar a este. Ele não é refeito a cada
 * troca de resposta: a folga conta de quando o último respondeu, e
 * ninguém segura a sala trocando sem parar.
 */
export async function fecharEmBreve(codigo, aoFechar) {
  const { fase, indice, inicioMs } = await salas.lerPerguntaAberta(codigo);
  if (fase !== "pergunta") return null;

  const pergunta = (await salas.lerPerguntas(codigo))?.[indice];
  if (!pergunta) return null;

  const restanteMs = pergunta.segundos * 1000 + TOLERANCIA_MS - (Date.now() - inicioMs);

  // O tempo acaba antes da folga: o cronômetro da pergunta já fecha.
  if (restanteMs <= FOLGA_TODOS_RESPONDERAM_MS) return Math.max(0, restanteMs);

  cancelarCronometro(codigo);

  const cronometro = setTimeout(async () => {
    cronometros.delete(codigo);

    // Com mais de uma instância, este cronômetro pode morar numa
    // instância e o fechamento acontecer em outra. Se a pergunta já
    // fechou e a próxima abriu, fechar agora encerraria a errada.
    const agora = await salas.lerPerguntaAberta(codigo);
    if (agora.fase === "pergunta" && agora.indice === indice) aoFechar();
  }, FOLGA_TODOS_RESPONDERAM_MS);

  cronometro.unref(); // ver abrirPergunta
  cronometros.set(codigo, cronometro);

  return FOLGA_TODOS_RESPONDERAM_MS;
}

/**
 * Recebe a resposta de um jogador.
 *
 * Devolve { aceita, motivo } — e nunca diz se acertou. O jogador
 * descobre junto com todo mundo, quando a pergunta fecha. Dizer
 * na hora permitiria a quem respondeu avisar os colegas.
 */
export async function responder(codigo, jogadorId, alternativaId) {
  const { fase, indice, inicioMs } = await salas.lerPerguntaAberta(codigo);

  if (fase !== "pergunta") return { aceita: false, motivo: "nao-ha-pergunta-aberta" };

  const perguntas = await salas.lerPerguntas(codigo);
  const pergunta = perguntas?.[indice];
  if (!pergunta) return { aceita: false, motivo: "nao-ha-pergunta-aberta" };

  const alternativa = pergunta.alternativas.find((a) => a.id === alternativaId);
  if (!alternativa) return { aceita: false, motivo: "alternativa-invalida" };

  // Chegou no meio desta pergunta: assiste a ela e responde a próxima.
  // Responder agora seria jogar com o cronômetro dos outros já correndo.
  if (await salas.ehEspectador(codigo, jogadorId, indice)) {
    return { aceita: false, motivo: "espectador" };
  }

  // Aqui mora a regra 1. O cliente pode jurar que respondeu a
  // tempo; quem mede é este cálculo, contra a hora que ESTE
  // servidor carimbou quando abriu a pergunta.
  const decorridoMs = Date.now() - inicioMs;
  const limiteMs = pergunta.segundos * 1000 + TOLERANCIA_MS;

  if (decorridoMs > limiteMs) return { aceita: false, motivo: "tempo-esgotado" };

  const primeira = await salas.registrarResposta(codigo, indice, jogadorId, {
    alternativaId,
    decorridoMs
  });

  // `trocou`: já tinha respondido e mudou de ideia. Não conta de novo
  // em "quantos já responderam".
  return { aceita: true, trocou: !primeira };
}

/**
 * Fecha a pergunta, calcula os pontos e devolve o que transmitir.
 *
 * A pontuação está em pontuacao.js: metade pelo acerto, metade
 * pela velocidade, e o total pesado pelo tempo da pergunta —
 * pergunta curta vale mais que pergunta longa.
 */
export async function fecharPergunta(codigo) {
  cancelarCronometro(codigo);

  const { fase, indice } = await salas.lerPerguntaAberta(codigo);

  // Só quem reservar o fechamento continua; os outros caminhos
  // que tentaram fechar ao mesmo tempo param aqui, sem somar
  // ponto nenhum. Ver salas.reservarFechamento.
  if (fase !== "pergunta") return null;
  if (!(await salas.reservarFechamento(codigo, indice))) return null;

  const perguntas = await salas.lerPerguntas(codigo);
  const pergunta = perguntas?.[indice];

  if (!pergunta) return null;

  const correta = pergunta.alternativas.find((a) => a.correta);
  const respostas = await salas.lerRespostas(codigo, indice);

  const porJogador = new Map();

  // Acertos seguidos. Só quem acertou AGORA continua com sequência:
  // quem errou ou não respondeu fica de fora do objeto novo, e zera.
  const sequenciasAntes = await salas.lerSequencias(codigo);
  const sequencias = {};

  for (const resposta of respostas) {
    const acertou = resposta.alternativaId === correta.id;
    const sequencia = acertou ? (sequenciasAntes[resposta.jogadorId] ?? 0) + 1 : 0;
    const meu = resultadoDaResposta(pergunta, resposta, sequencia);

    if (meu.acertou) {
      sequencias[resposta.jogadorId] = sequencia;
      await salas.somarPontos(codigo, resposta.jogadorId, meu.ganhos);
    }

    porJogador.set(resposta.jogadorId, meu);
  }

  await salas.gravarSequencias(codigo, sequencias);

  await salas.marcarResultado(codigo, Date.now());

  const placar = await salas.lerPlacar(codigo);

  return {
    indice,
    ultima: indice === perguntas.length - 1,
    alternativaCorretaId: correta.id,
    distribuicao: distribuir(pergunta, respostas),
    placar,
    porJogador,
    // Em quantos segundos vem a próxima (ou o pódio): as telas contam.
    proximaEm: Math.ceil(ritmo.pausaResultadoMs / 1000)
  };
}

/**
 * Agenda o passo depois do resultado da pergunta `indice`: daqui a
 * `esperaMs` (a pausa inteira, ou o que sobra dela numa retomada),
 * chama aoAvancar(indice + 1) — que abre a próxima ou, depois da
 * última, termina a partida.
 *
 * Só avança se a sala ainda está naquele resultado, e só uma vez
 * (salas.reservarAvanco).
 */
export function agendarAvanco(codigo, indice, aoAvancar, esperaMs = ritmo.pausaResultadoMs) {
  cancelarCronometro(codigo);

  const cronometro = setTimeout(async () => {
    cronometros.delete(codigo);

    try {
      const agora = await salas.lerPerguntaAberta(codigo);
      if (agora.fase !== "resultado" || agora.indice !== indice) return;
      if (!(await salas.reservarAvanco(codigo, indice))) return;

      aoAvancar(indice + 1);
    } catch (erro) {
      // Um relógio não tem quem receba o erro: fica no log.
      console.error("Não consegui avançar a partida", codigo, erro.message);
    }
  }, Math.max(0, esperaMs));

  cronometro.unref(); // ver abrirPergunta
  cronometros.set(codigo, cronometro);
}

/**
 * O que um jogador ganhou numa pergunta, sabendo a sequência de
 * acertos com que ele chegou nela (contando esta).
 *
 * Separado de fecharPergunta porque quem volta à sala durante o
 * resultado precisa ver o MESMO veredito que os outros viram no
 * fechamento — e duas contas escritas em dois lugares acabam
 * discordando um dia.
 */
function resultadoDaResposta(pergunta, resposta, sequencia) {
  const correta = pergunta.alternativas.find((a) => a.correta);
  const acertou = resposta.alternativaId === correta.id;

  if (!acertou) {
    return { acertou, ganhos: 0, bonus: 0, sequencia: 0, alternativaId: resposta.alternativaId };
  }

  const base = pontosDoAcerto(pergunta.segundos, resposta.decorridoMs);
  const bonus = bonusDaSequencia(base, sequencia);
  return { acertou, ganhos: base + bonus, bonus, sequencia, alternativaId: resposta.alternativaId };
}

/**
 * Quantos escolheram cada alternativa — é o gráfico que o
 * apresentador mostra e a parte mais divertida de um quiz ao
 * vivo: ver que metade da sala caiu na mesma pegadinha.
 */
function distribuir(pergunta, respostas) {
  return pergunta.alternativas.map((a) => ({
    id: a.id,
    texto: a.texto,
    correta: a.correta,
    escolhas: respostas.filter((r) => r.alternativaId === a.id).length
  }));
}

/**
 * O que mandar a um jogador que volta à sala com a partida andando
 * — recarregou a página, a rede caiu, trocou de aba no celular.
 *
 * Sem isto ele ficava na tela de entrada até a PRÓXIMA pergunta,
 * como se tivesse sido expulso, e perdia a que estava no ar.
 *
 * Devolve as mensagens na ordem em que a tela as espera (a mesma
 * do fechamento: o veredito pessoal antes do resultado da sala).
 * Na sala de espera e depois do fim, não há o que mandar.
 *
 * `novo`: a pessoa não estava na partida (chegou agora). No meio de
 * uma pergunta, ela ASSISTE a essa pergunta e responde a próxima; no
 * resultado, vê o resultado e joga a seguinte.
 */
export async function situacaoParaQuemVolta(codigo, jogadorId, { novo = false } = {}) {
  const { fase, indice, inicioMs, fechouEmMs } = await salas.lerPerguntaAberta(codigo);
  if ((fase !== "pergunta" && fase !== "resultado") || indice === null) return [];

  const perguntas = await salas.lerPerguntas(codigo);
  const pergunta = perguntas?.[indice];
  if (!pergunta) return [];

  const respostas = await salas.lerRespostas(codigo, indice);
  const minha = respostas.find((r) => r.jogadorId === jogadorId);

  if (fase === "pergunta") {
    // Chegou agora (ou já tinha chegado nesta mesma pergunta e
    // recarregou): só assiste a esta.
    if (novo) await salas.marcarEspectador(codigo, jogadorId, indice);
    const espectador = novo || await salas.ehEspectador(codigo, jogadorId, indice);

    // O tempo que SOBRA, e não o da pergunta inteira: o cronômetro
    // da tela tem de zerar junto com o do servidor.
    const restanteMs = pergunta.segundos * 1000 - (Date.now() - inicioMs);
    const mensagens = [{
      ...paraOsJogadores(pergunta, indice, perguntas.length),
      segundos: Math.max(0, Math.ceil(restanteMs / 1000)),
      // Já tinha respondido antes de cair: a tela marca a escolha
      // e trava, em vez de oferecer uma segunda resposta que o
      // servidor recusaria.
      suaResposta: minha?.alternativaId ?? null,
      espectador
    }];
    if (minha) mensagens.push({ tipo: "resposta-recebida" });
    return mensagens;
  }

  // Resultado na tela. As sequências gravadas já são as de DEPOIS
  // desta pergunta: quem acertou está lá com a sequência que fez.
  const mensagens = [];
  if (minha) {
    const sequencias = await salas.lerSequencias(codigo);
    mensagens.push({ tipo: "sua-resposta", ...resultadoDaResposta(pergunta, minha, sequencias[jogadorId] ?? 0) });
  }

  mensagens.push({
    tipo: "resultado",
    indice,
    // Não jogou esta (chegou agora, ou chegou no meio dela): a tela diz
    // "a próxima é sua" em vez de "você não respondeu".
    assistiu: !minha && (novo || await salas.ehEspectador(codigo, jogadorId, indice)),
    ultima: indice === perguntas.length - 1,
    alternativaCorretaId: pergunta.alternativas.find((a) => a.correta).id,
    distribuicao: distribuir(pergunta, respostas),
    placar: await salas.lerPlacar(codigo),
    // O que SOBRA da pausa, como o tempo da pergunta para quem volta.
    proximaEm: Math.max(0, Math.ceil((ritmo.pausaResultadoMs - (Date.now() - (fechouEmMs ?? Date.now()))) / 1000))
  });
  return mensagens;
}

/**
 * Quantas pessoas podem responder a pergunta que está no ar: todos,
 * menos quem chegou no meio dela. É contra esse número que se decide
 * "todo mundo já respondeu" — senão a pergunta ficaria esperando quem
 * não pode responder.
 */
export async function quantosRespondem(codigo) {
  const { indice } = await salas.lerPerguntaAberta(codigo);
  const todos = (await salas.listarJogadores(codigo)).length;
  if (indice === null) return todos;
  return todos - (await salas.contarEspectadores(codigo, indice));
}

/** Quantas pessoas já responderam a pergunta que está no ar. */
export async function contarRespostas(codigo) {
  const { indice } = await salas.lerPerguntaAberta(codigo);
  if (indice === null) return 0;

  return (await salas.lerRespostas(codigo, indice)).length;
}

/**
 * Religa o relógio da partida, se este processo não tem um — o
 * servidor reiniciou, ou a partida andava em outra instância que
 * caiu. Com a pergunta no ar, fecha no tempo que sobra; no resultado,
 * avança no que sobra da pausa (na hora, se já acabou).
 *
 * Dois cronômetros para a mesma pergunta, em instâncias diferentes,
 * não contam ponto duas vezes: quem fecha reserva o fechamento antes
 * (ver salas.reservarFechamento).
 */
export async function retomarCronometro(codigo, { aoFechar, aoAvancar }) {
  if (cronometros.has(codigo)) return;

  const { fase, indice, inicioMs, fechouEmMs } = await salas.lerPerguntaAberta(codigo);

  // No resultado: avança no que sobra da pausa.
  if (fase === "resultado" && fechouEmMs !== null) {
    agendarAvanco(codigo, indice, aoAvancar, ritmo.pausaResultadoMs - (Date.now() - fechouEmMs));
    return;
  }

  if (fase !== "pergunta" || inicioMs === null) return;

  const pergunta = (await salas.lerPerguntas(codigo))?.[indice];
  if (!pergunta) return;

  const restanteMs = Math.max(0, pergunta.segundos * 1000 + TOLERANCIA_MS - (Date.now() - inicioMs));

  const cronometro = setTimeout(async () => {
    cronometros.delete(codigo);
    const agora = await salas.lerPerguntaAberta(codigo);
    if (agora.fase === "pergunta" && agora.indice === indice) aoFechar();
  }, restanteMs);

  cronometro.unref(); // ver abrirPergunta
  cronometros.set(codigo, cronometro);
}

export function esquecerCronometro(codigo) {
  cancelarCronometro(codigo);
}

/**
 * Grava o placar final no Postgres.
 *
 * O placar mora no Redis e some com a sala. O ranking do dia e a
 * avaliação do quiz precisam dele depois disso, então no fim da
 * partida ele vira linha de tabela.
 *
 * Um INSERT só, com o placar inteiro passando como JSON: com 30
 * jogadores, um INSERT por pessoa seriam 30 idas ao banco no
 * momento exato em que a sala inteira espera a tela final.
 *
 * ON CONFLICT DO NOTHING: se o fim for processado duas vezes, a
 * segunda não duplica ninguém.
 */
// `chavePartida` é o código da sala na primeira partida dela, e
// "código-2", "código-3"... nas seguintes (ver salas.chaveDaPartida).
export async function gravarResultados(chavePartida, quizId, placar, contas = {}) {
  if (placar.length === 0) return;

  const linhas = placar.map((jogador, i) => ({
    id: jogador.id,
    apelido: jogador.apelido,
    pontos: jogador.pontos,
    posicao: i + 1,
    // null para quem jogou sem conta: joga, mas não entra no
    // ranking do dia.
    usuario_id: contas[jogador.id] ?? null
  }));

  await pool.query(
    // vale_ranking é decidido AGORA, pela situação do quiz no fim
    // da partida. Jogar o próprio rascunho sabendo as respostas e
    // só depois publicá-lo não transforma aquelas partidas em pontos.
    //
    // E para quem tem conta, mais duas travas contra inflar o ranking:
    //   - o autor não pontua no próprio quiz (ele sabe o gabarito);
    //   - só a PRIMEIRA partida do dia em cada quiz vale. Repetir o
    //     mesmo quiz já decorado dez vezes renderia dez vezes os
    //     pontos sem mérito nenhum.
    // A partida acontece do mesmo jeito; só não soma no ranking.
    `INSERT INTO resultados
       (quiz_id, sala, jogador_id, apelido, pontos, posicao, usuario_id, vale_ranking)
     SELECT $1, $2, x.id, x.apelido, x.pontos, x.posicao, x.usuario_id,
            COALESCE(q.situacao = 'publicado', FALSE)
              AND (x.usuario_id IS NULL
                   OR (x.usuario_id IS DISTINCT FROM q.usuario_id
                       AND NOT EXISTS (
                         SELECT 1 FROM resultados r
                          WHERE r.usuario_id = x.usuario_id
                            AND r.quiz_id = $1
                            AND r.vale_ranking
                            AND r.terminado_em >= inicio_do_dia())))
       FROM jsonb_to_recordset($3::jsonb)
         AS x(id text, apelido text, pontos int, posicao int, usuario_id int)
       LEFT JOIN quizzes q ON q.id = $1
     ON CONFLICT (sala, jogador_id) DO NOTHING`,
    [quizId, chavePartida, JSON.stringify(linhas)]
  );
}

/**
 * O jogador dá nota ao quiz que acabou de jogar.
 *
 * O quiz não vem do cliente: sai da linha de resultado desta
 * pessoa nesta sala. Assim não há como mandar nota para um quiz
 * que não se jogou — e se a linha não existe (a partida ainda não
 * terminou, ou o id é de outra sala), o INSERT não insere nada.
 *
 * Votar de novo troca a nota em vez de somar outra.
 */
export async function avaliar(chavePartida, jogadorId, nota) {
  if (!Number.isInteger(nota) || nota < 1 || nota > 5) {
    return { aceita: false, motivo: "nota-invalida" };
  }

  const { rows } = await pool.query(
    `INSERT INTO avaliacoes (quiz_id, sala, jogador_id, nota)
     SELECT quiz_id, sala, jogador_id, $3
       FROM resultados
      WHERE sala = $1 AND jogador_id = $2
     ON CONFLICT (sala, jogador_id)
       DO UPDATE SET nota = EXCLUDED.nota, avaliado_em = now()
     RETURNING nota`,
    [chavePartida, jogadorId, nota]
  );

  if (rows.length === 0) return { aceita: false, motivo: "partida-nao-terminou" };
  return { aceita: true, nota: rows[0].nota };
}
