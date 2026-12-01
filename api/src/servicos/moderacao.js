// ============================================================
// Moderação de quizzes
//
// As regras de quem entra no catálogo, num lugar só. As rotas do
// dono (pedir aprovação, denunciar) e as do administrador (decidir)
// chamam daqui, para nenhuma das duas reinventar a outra.
//
// O caminho de um quiz:
//
//   rascunho ──(dono pede)──> IA ──> publicado | recusado | revisao
//   publicado ──(3 denúncias)──> revisao
//   revisao ──(administrador)──> publicado | recusado
//   recusado ──(dono edita)──> rascunho
//
// PUBLICADO NÃO SE EDITA. O dono só bloqueia e desbloqueia
// perguntas; para mudar conteúdo, duplica, e a cópia nasce
// rascunho. Assim o que está no catálogo é sempre exatamente o
// que foi aprovado.
// ============================================================

import { pool } from "../../db/pool.js";
import { moderarQuiz, sugerirRespostaContestacao, triarDenuncia, ErroIA } from "./ia.js";
import { notificar } from "./notificacoes.js";

/**
 * Quantas pessoas diferentes precisam denunciar para o quiz sair
 * do ar sozinho, antes de um administrador olhar.
 *
 * Uma só deixaria qualquer um derrubar qualquer quiz. Muitas
 * deixariam um quiz ruim no ar tempo demais. Três é o meio-termo
 * comum: exige que mais de uma pessoa tenha visto o problema.
 */
export const LIMITE_DENUNCIAS = 3;

const SITUACAO_POR_DECISAO = {
  aprovar: "publicado",
  recusar: "recusado",
  revisar: "revisao"
};

/**
 * O quiz inteiro, como a IA e o administrador precisam ler.
 *
 * TODAS as perguntas, inclusive as bloqueadas: uma bloqueada pode
 * ser desbloqueada depois, e desbloquear não passa pela moderação.
 * Se ela não fosse lida agora, seria o jeito de entrar com
 * conteúdo que ninguém viu.
 */
export async function carregarParaModeracao(id) {
  const { rows } = await pool.query(
    `SELECT q.id, q.titulo, q.descricao, q.categoria, q.usuario_id,
            q.situacao, q.versao, q.criado_em,
            c.tipo AS capa_tipo, c.bytes AS capa_bytes,
            (SELECT COUNT(*) FROM perguntas p
              WHERE p.quiz_id = q.id AND p.ativa)::int AS ativas,
            COALESCE((
              SELECT json_agg(json_build_object(
                       'id', p.id,
                       'enunciado', p.enunciado,
                       'ativa', p.ativa,
                       'alternativas', (
                         SELECT json_agg(json_build_object('texto', a.texto, 'correta', a.correta)
                                         ORDER BY a.ordem)
                           FROM alternativas a WHERE a.pergunta_id = p.id)
                     ) ORDER BY p.ativa DESC, p.ordem, p.id)
                FROM perguntas p WHERE p.quiz_id = q.id
            ), '[]') AS perguntas
       FROM quizzes q
       LEFT JOIN capas c ON c.quiz_id = q.id
      WHERE q.id = $1`,
    [id]
  );

  return rows[0] ?? null;
}

/**
 * Passa o quiz pela IA e grava o veredito.
 *
 * A capa, se houver, vai junto: são os bytes que o dono enviou e
 * que estão guardados aqui — exatamente o que o catálogo vai
 * mostrar. Perguntas certas com uma capa imprópria são recusadas
 * do mesmo jeito.
 *
 * Devolve { situacao, motivo } — ou { mudou: true } quando o quiz
 * foi editado durante a análise (inclusive trocando a capa). Nesse
 * caso NADA é gravado: o que a IA aprovou já não é o que está no
 * banco.
 *
 * Se a IA falhar (cota, rede), o ErroIA sobe e a situação fica como
 * estava. Falha não aprova.
 */
export async function analisarComIA(quiz) {
  const capa = quiz.capa_bytes ? { tipo: quiz.capa_tipo, bytes: quiz.capa_bytes } : null;

  // As etiquetas mais usadas vão junto, para a IA reaproveitar em vez
  // de inventar uma grafia nova a cada quiz.
  const { rows: emUso } = await pool.query(
    `SELECT e AS etiqueta
       FROM quizzes q, unnest(q.etiquetas) AS e
      WHERE q.situacao = 'publicado'
      GROUP BY e ORDER BY COUNT(*) DESC, e LIMIT 60`
  );

  const veredito = await moderarQuiz({ ...quiz, etiquetasEmUso: emUso.map((l) => l.etiqueta) }, capa);
  const situacao = SITUACAO_POR_DECISAO[veredito.decisao];

  const { rowCount } = await pool.query(
    `UPDATE quizzes
        SET situacao = $1,
            moderacao_motivo = $2,
            moderacao_por = 'ia',
            moderacao_em = now(),
            -- A categoria e as etiquetas são as que a IA viu no conteúdo.
            categoria = $5,
            etiquetas = $6,
            -- Para o administrador, se for para a fila: o que a IA
            -- faria e quais perguntas apontou.
            sugestao_ia = $7,
            perguntas_suspeitas = $8,
            recado_ia = $9
      WHERE id = $3 AND versao = $4`,
    [situacao, veredito.motivo, quiz.id, quiz.versao, veredito.assunto, veredito.etiquetas,
     veredito.sugestao, veredito.perguntas, veredito.recado]
  );

  if (rowCount === 0) return { mudou: true };

  // O autor fica sabendo, também depois (a tela de publicar mostra na
  // hora, mas o histórico fica nas notificações).
  await notificar(pool, {
    quizId: quiz.id,
    tipo: { publicado: "publicado", recusado: "recusado", revisao: "em-revisao" }[situacao],
    mensagem: situacao === "publicado" ? null : veredito.motivo
  });

  return { situacao, motivo: veredito.motivo, categoria: veredito.categoria };
}

/**
 * Registra uma edição de conteúdo.
 *
 * A versão sobe sempre — é ela que invalida uma análise que estava
 * em andamento. Recusado volta a rascunho, para o dono corrigir e
 * mandar de novo.
 *
 * Quiz em revisão continua em revisão: quem decide é o
 * administrador, e ele vai ler a versão nova.
 *
 * Publicado nunca chega aqui: as rotas de edição recusam antes.
 *
 * Recebe o `cliente` de quem chamou, para entrar na mesma
 * transação da edição.
 */
export async function marcarEditado(cliente, id) {
  const { rows } = await cliente.query(
    `UPDATE quizzes
        SET versao = versao + 1,
            situacao = CASE WHEN situacao = 'revisao' THEN 'revisao' ELSE 'rascunho' END,
            moderacao_motivo = CASE WHEN situacao = 'revisao' THEN moderacao_motivo END,
            moderacao_por = CASE WHEN situacao = 'revisao' THEN moderacao_por END,
            moderacao_em = CASE WHEN situacao = 'revisao' THEN moderacao_em END
      WHERE id = $1
      RETURNING situacao`,
    [id]
  );

  return rows[0]?.situacao ?? null;
}

/**
 * A IA lê a denúncia junto com o quiz (migração 025). Devolve a
 * triagem, ou null se a IA não respondeu — e aí a denúncia vai para
 * a fila como antes: falha da IA nunca some com uma denúncia.
 */
export async function triar(quizId, { motivo, detalhe }) {
  const quiz = await carregarParaModeracao(quizId);
  if (!quiz) return null;

  try {
    return await triarDenuncia(quiz, { motivo, detalhe });
  } catch (erro) {
    if (!(erro instanceof ErroIA)) throw erro;
    console.log(`Triagem da denúncia sem IA (${erro.codigo}): vai para a fila.`);
    return null;
  }
}

/**
 * Grava a denúncia na hora, como "pendente" (migração 027). A IA lê
 * depois, em triarEmSegundoPlano.
 *
 * Devolve { registrada: false } se esta pessoa já tinha uma
 * denúncia aberta neste quiz; senão { registrada: true, id }.
 */
/**
 * A IA lê uma contestação e sugere ao administrador a resposta
 * (migração 032). Em segundo plano: o autor não espera por ela.
 * Falhou? A contestação fica "sem-ia" e o administrador decide
 * sozinho, como antes.
 */
export async function analisarContestacaoEmSegundoPlano(contestacaoId) {
  try {
    const { rows } = await pool.query(
      "SELECT quiz_id, mensagem, motivo_recusa FROM contestacoes WHERE id = $1",
      [contestacaoId]
    );
    if (rows.length === 0) return null;
    const { quiz_id: quizId, mensagem, motivo_recusa: motivoRecusa } = rows[0];

    const quiz = await carregarParaModeracao(quizId);
    let resposta = null;
    if (quiz) {
      try {
        resposta = await sugerirRespostaContestacao(quiz, { mensagem, motivoRecusa });
      } catch (erro) {
        if (!(erro instanceof ErroIA)) throw erro;
        console.log(`Contestação ${contestacaoId} sem IA (${erro.codigo}): o administrador decide sozinho.`);
      }
    }

    await pool.query(
      `UPDATE contestacoes
          SET analise = $2, decisao_ia = $3, sugestao = $4, recado = $5
        WHERE id = $1`,
      [contestacaoId, resposta ? "pronta" : "sem-ia", resposta?.decisao ?? null,
       resposta?.sugestao ?? null, resposta?.recado ?? null]
    );
    return resposta;
  } catch (erro) {
    console.error(`Leitura da contestação ${contestacaoId} falhou:`, erro.message);
    await pool
      .query("UPDATE contestacoes SET analise = 'sem-ia' WHERE id = $1 AND analise = 'pendente'", [contestacaoId])
      .catch(() => {});
    return null;
  }
}

export async function registrarDenuncia({ quizId, usuarioId, motivo, detalhe }) {
  const { rows } = await pool.query(
    `INSERT INTO denuncias (quiz_id, usuario_id, motivo, detalhe, triagem)
     VALUES ($1, $2, $3, $4, 'pendente')
     ON CONFLICT (quiz_id, usuario_id) WHERE resolvida_em IS NULL DO NOTHING
     RETURNING id`,
    [quizId, usuarioId, motivo, detalhe]
  );

  return rows.length === 0 ? { registrada: false } : { registrada: true, id: rows[0].id };
}

/**
 * A IA lê a denúncia e o resultado é gravado.
 *
 * Roda DEPOIS de a denúncia já estar gravada, sem segurar ninguém:
 * a rota espera uns segundos e, se a IA demorar, responde e deixa
 * isto terminando sozinho. Nunca lança — erro aqui só é registrado
 * (a denúncia fica "sem-ia" e vale como antes da triagem).
 *
 * Devolve a triagem gravada: { veredito, motivo, ... }.
 */
export async function triarEmSegundoPlano(denunciaId) {
  try {
    const { rows } = await pool.query(
      "SELECT quiz_id, motivo, detalhe FROM denuncias WHERE id = $1",
      [denunciaId]
    );
    if (rows.length === 0) return null;
    const { quiz_id: quizId, motivo, detalhe } = rows[0];

    const triagem = (await triar(quizId, { motivo, detalhe })) ?? { veredito: "sem-ia" };
    const arquivada = triagem.veredito === "arquivada";

    await pool.query(
      `UPDATE denuncias
          SET triagem = $2, triagem_motivo = $3, sugestao = $4, perguntas_suspeitas = $5,
              recado = $6, resolvida_em = CASE WHEN $7::bool THEN now() ELSE resolvida_em END,
              titulo_sugerido = $8
        WHERE id = $1`,
      [denunciaId, triagem.veredito, triagem.motivo ?? null, triagem.sugestao ?? null,
       triagem.perguntas ?? [], triagem.recado ?? null, arquivada, triagem.titulo ?? null]
    );

    if (arquivada) await devolverSeNaoHaMaisMotivo(quizId);
    else await tirarDoArSeForPreciso(quizId);
    return triagem;
  } catch (erro) {
    console.error(`Triagem da denúncia ${denunciaId} falhou:`, erro.message);
    return null;
  }
}

/**
 * O contrário de tirarDoArSeForPreciso: o quiz saiu do ar por
 * denúncias (contando as que a IA ainda não tinha lido) e, lidas,
 * elas foram arquivadas. Sem mais três que contam, ele volta ao
 * catálogo sozinho — não fica parado na fila sem motivo.
 *
 * Só desfaz o que as DENÚNCIAS fizeram: quiz que um administrador ou
 * a análise de publicação deixou em revisão continua lá.
 */
async function devolverSeNaoHaMaisMotivo(quizId) {
  const { rowCount } = await pool.query(
    `UPDATE quizzes
        SET situacao = 'publicado',
            moderacao_motivo = 'As denúncias foram analisadas e arquivadas.',
            moderacao_em = now()
      WHERE id = $1 AND situacao = 'revisao' AND moderacao_por = 'denuncias'
        AND (SELECT COUNT(DISTINCT usuario_id) FROM denuncias
              WHERE quiz_id = $1 AND resolvida_em IS NULL
                AND triagem IN ('procede', 'duvida', 'sem-ia')) < $2`,
    [quizId, LIMITE_DENUNCIAS]
  );

  if (rowCount > 0) {
    await notificar(pool, { quizId, tipo: "devolvido", mensagem: "As denúncias foram analisadas e arquivadas." });
  }
}

/**
 * Com três pessoas diferentes numa denúncia que conta, o quiz sai do
 * ar até um administrador olhar. Conta a que a IA leu e não arquivou
 * (procede, duvida) e a que ela não conseguiu ler (sem-ia); a
 * pendente ainda não.
 */
async function tirarDoArSeForPreciso(quizId) {
  const cliente = await pool.connect();

  try {
    await cliente.query("BEGIN");

    const { rows } = await cliente.query(
      `SELECT COUNT(DISTINCT usuario_id)::int AS pessoas
         FROM denuncias
        WHERE quiz_id = $1 AND resolvida_em IS NULL
          AND triagem IN ('procede', 'duvida', 'sem-ia')`,
      [quizId]
    );

    const pessoas = rows[0].pessoas;

    if (pessoas >= LIMITE_DENUNCIAS) {
      const { rowCount } = await cliente.query(
        `UPDATE quizzes
            SET situacao = 'revisao',
                moderacao_motivo = $2,
                moderacao_por = 'denuncias',
                moderacao_em = now()
          WHERE id = $1 AND situacao = 'publicado'`,
        [quizId, `Denunciado por ${pessoas} pessoas. Fora do catálogo até um administrador revisar.`]
      );

      if (rowCount > 0) {
        await notificar(cliente, {
          quizId,
          tipo: "tirado-do-ar",
          mensagem: "Algumas pessoas denunciaram este quiz. Ele volta ao catálogo se um moderador concordar que está tudo certo."
        });
      }
    }

    await cliente.query("COMMIT");
  } catch (erro) {
    await cliente.query("ROLLBACK");
    throw erro;
  } finally {
    cliente.release();
  }
}
