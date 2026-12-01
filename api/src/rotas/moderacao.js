// ============================================================
// Rotas de moderação (administrador)
// Prefixo: /api/moderacao
//
// A fila do que precisa de um humano: o que a IA não teve certeza
// e o que foi denunciado. A IA é a primeira barreira; isto é para
// o que passou por ela e não deveria, ou para o que ela parou e
// talvez não precisasse.
// ============================================================

import { Router } from "express";

import { pool } from "../../db/pool.js";
import { exigirAdmin, exigirLogin } from "../middlewares/autenticacao.js";
import { erroTermoQueEnvelhece, lerInteiro, MIN_PERGUNTAS, validarTitulo } from "../util/validacao.js";
import { notificar } from "../servicos/notificacoes.js";

const router = Router();

router.use(exigirLogin, exigirAdmin);

/**
 * GET /api/moderacao/fila
 *
 * Quizzes em revisão e quizzes publicados com denúncia aberta,
 * com tudo que o administrador precisa para decidir sem abrir
 * outra tela: o conteúdo inteiro (bloqueadas incluídas, que podem
 * voltar a qualquer momento), as denúncias e o porquê de estar ali.
 *
 * Primeiro os que estão fora do ar esperando decisão; depois os
 * publicados denunciados, que ainda estão visíveis.
 */
router.get("/fila", async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT q.id, q.titulo, q.descricao, q.categoria,
              -- A mesma capa que a IA viu e que o público veria.
              (CASE WHEN EXISTS (SELECT 1 FROM capas c WHERE c.quiz_id = q.id)
                    THEN '/api/quizzes/' || q.id || '/capa?v=' || q.versao END) AS capa_url,
              q.situacao, q.moderacao_motivo, q.moderacao_por, q.versao,
              u.nome AS autor,
              -- O que a IA sugere ao administrador: a da análise de
              -- publicação, se foi ela que mandou para cá; senão, a da
              -- denúncia aberta mais recente que trouxe uma.
              COALESCE(
                -- Numa contestação, a resposta que a IA sugere (migração 032).
                CASE WHEN q.moderacao_por = 'contestacao' THEN
                  (SELECT c.sugestao FROM contestacoes c
                    WHERE c.quiz_id = q.id AND c.resolvida_em IS NULL
                    ORDER BY c.criada_em DESC LIMIT 1) END,
                CASE WHEN q.situacao = 'revisao' AND q.moderacao_por = 'ia' THEN q.sugestao_ia END,
                (SELECT d.sugestao FROM denuncias d
                  WHERE d.quiz_id = q.id AND d.resolvida_em IS NULL AND d.sugestao IS NOT NULL
                  ORDER BY d.criada_em DESC LIMIT 1)
              ) AS sugestao,
              -- O recado ao autor que a IA escreveu, da mesma fonte da
              -- sugestão: a tela já preenche o motivo com ele.
              COALESCE(
                CASE WHEN q.moderacao_por = 'contestacao' THEN
                  (SELECT c.recado FROM contestacoes c
                    WHERE c.quiz_id = q.id AND c.resolvida_em IS NULL
                    ORDER BY c.criada_em DESC LIMIT 1) END,
                CASE WHEN q.situacao = 'revisao' AND q.moderacao_por = 'ia' THEN q.recado_ia END,
                (SELECT d.recado FROM denuncias d
                  WHERE d.quiz_id = q.id AND d.resolvida_em IS NULL AND d.recado IS NOT NULL
                  ORDER BY d.criada_em DESC LIMIT 1)
              ) AS recado,
              -- O título que a IA propõe quando o quiz só envelheceu
              -- ("de hoje" -> "em 2024"): a tela preenche o campo com ele.
              (SELECT d.titulo_sugerido FROM denuncias d
                WHERE d.quiz_id = q.id AND d.resolvida_em IS NULL AND d.titulo_sugerido IS NOT NULL
                ORDER BY d.criada_em DESC LIMIT 1) AS titulo_sugerido,
              -- O autor contestou a recusa: o que ele disse e a que respondia.
              (SELECT json_build_object('mensagem', c.mensagem, 'motivo_recusa', c.motivo_recusa,
                                        'criada_em', c.criada_em, 'analise', c.analise,
                                        'decisao_ia', c.decisao_ia)
                 FROM contestacoes c
                WHERE c.quiz_id = q.id AND c.resolvida_em IS NULL
                ORDER BY c.criada_em DESC LIMIT 1) AS contestacao,
              COALESCE((
                SELECT json_agg(json_build_object(
                         'motivo', d.motivo, 'detalhe', d.detalhe, 'criada_em', d.criada_em,
                         'triagem', d.triagem, 'triagem_motivo', d.triagem_motivo
                       ) ORDER BY d.criada_em)
                  FROM denuncias d
                 WHERE d.quiz_id = q.id AND d.resolvida_em IS NULL
              ), '[]') AS denuncias,
              COALESCE((
                SELECT json_agg(json_build_object(
                         'id', p.id,
                         'enunciado', p.enunciado,
                         'ativa', p.ativa,
                         -- Apontada pela IA, na análise ou numa denúncia aberta.
                         'suspeita', p.id = ANY(q.perguntas_suspeitas) OR EXISTS (
                           SELECT 1 FROM denuncias d
                            WHERE d.quiz_id = q.id AND d.resolvida_em IS NULL
                              AND p.id = ANY(d.perguntas_suspeitas)),
                         'alternativas', (
                           SELECT json_agg(json_build_object('texto', a.texto, 'correta', a.correta)
                                           ORDER BY a.ordem)
                             FROM alternativas a WHERE a.pergunta_id = p.id)
                       ) ORDER BY p.ativa DESC, p.ordem, p.id)
                  FROM perguntas p WHERE p.quiz_id = q.id
              ), '[]') AS perguntas
         FROM quizzes q
         LEFT JOIN usuarios u ON u.id = q.usuario_id
        WHERE q.situacao = 'revisao'
           OR EXISTS (SELECT 1 FROM denuncias d
                       WHERE d.quiz_id = q.id AND d.resolvida_em IS NULL)
        ORDER BY (q.situacao = 'revisao') DESC, q.moderacao_em ASC NULLS LAST`
    );

    res.json({ fila: rows });
  } catch (erro) {
    next(erro);
  }
});

/**
 * POST /api/moderacao/:id
 * body: { decisao: "publicar" | "recusar", motivo?, versao, titulo? }
 *
 * `titulo` (só ao publicar): renomeia o quiz. É o caminho para um
 * quiz que envelheceu — "Seleção brasileira de hoje" vira "Seleção
 * brasileira em 2024" e volta ao catálogo como está, sem mudar
 * resposta nenhuma. Quem renomeia é o administrador: o autor, no
 * modo correção, não mexe no título.
 *
 * Decide e encerra as denúncias abertas do quiz.
 *
 * A `versao` é a que o administrador LEU. Se o dono editou depois
 * disso, a decisão é recusada: aprovar seria aprovar um texto que
 * o administrador não viu. Mesma regra da análise da IA.
 */
router.post("/:id", async (req, res, next) => {
  const id = lerInteiro(req.params.id, { padrao: null, minimo: 1, maximo: 2147483647 });
  if (id === null) return res.status(400).json({ erro: "Id inválido" });

  const { decisao, motivo } = req.body ?? {};
  const versao = lerInteiro(req.body?.versao, { padrao: null, minimo: 0, maximo: 2147483647 });

  if (!["publicar", "recusar"].includes(decisao)) {
    return res.status(400).json({ erro: "Decisão inválida" });
  }

  // Renomear só ao publicar: recusado, o quiz nem está no catálogo.
  const titulo = decisao === "publicar" && req.body?.titulo !== undefined ? req.body.titulo : undefined;
  if (titulo !== undefined) {
    // Renomear é justamente para tirar o "de hoje": não pode pôr outro.
    const erroTitulo = validarTitulo(titulo) ?? erroTermoQueEnvelhece({ titulo });
    if (erroTitulo) return res.status(400).json({ erro: erroTitulo });
  }
  if (versao === null) return res.status(400).json({ erro: "Informe a versão que você revisou" });

  // Publicar com menos perguntas que o mínimo poria no catálogo um
  // quiz que não abre sala (acontece depois de remover perguntas).
  if (decisao === "publicar") {
    const { rows } = await pool.query(
      "SELECT COUNT(*)::int AS ativas FROM perguntas WHERE quiz_id = $1 AND ativa",
      [id]
    );
    if (rows[0].ativas < MIN_PERGUNTAS) {
      return res.status(409).json({
        erro: `Com ${rows[0].ativas} pergunta(s) no jogo o quiz não abre sala (mínimo ${MIN_PERGUNTAS}). ` +
          "Recuse e diga ao autor o que corrigir."
      });
    }
  }

  // Recusar sem dizer por quê deixa o dono sem saber o que corrigir.
  const texto = typeof motivo === "string" ? motivo.trim().slice(0, 300) : "";
  if (decisao === "recusar" && !texto) {
    return res.status(400).json({ erro: "Diga ao autor o motivo da recusa" });
  }

  const cliente = await pool.connect();

  try {
    await cliente.query("BEGIN");

    // Como estava antes: decide qual notificação o autor recebe.
    const { rows: antes } = await cliente.query(
      "SELECT situacao, moderacao_por, titulo FROM quizzes WHERE id = $1 FOR UPDATE",
      [id]
    );

    // Renomeou de verdade? (o mesmo título não conta)
    const novoTitulo = titulo !== undefined && antes[0] && titulo.trim() !== antes[0].titulo
      ? titulo.trim()
      : null;
    const padrao = novoTitulo
      ? `Voltou ao catálogo com o título “${novoTitulo}”.`
      : "Aprovado por um administrador.";

    const { rowCount } = await cliente.query(
      `UPDATE quizzes
          SET situacao = $1,
              moderacao_motivo = $2,
              moderacao_por = 'admin',
              moderacao_em = now(),
              titulo = COALESCE($5, titulo)
        WHERE id = $3 AND versao = $4`,
      [
        decisao === "publicar" ? "publicado" : "recusado",
        decisao === "publicar" ? texto || padrao : texto,
        id,
        versao,
        novoTitulo
      ]
    );

    if (rowCount === 0) {
      await cliente.query("ROLLBACK");

      const { rows } = await pool.query("SELECT 1 FROM quizzes WHERE id = $1", [id]);
      return rows.length === 0
        ? res.status(404).json({ erro: "Quiz não encontrado" })
        : res.status(409).json({ erro: "O autor editou o quiz depois que você abriu. Recarregue a fila." });
    }

    await cliente.query(
      "UPDATE denuncias SET resolvida_em = now() WHERE quiz_id = $1 AND resolvida_em IS NULL",
      [id]
    );

    // A notificação nasce na mesma transação da decisão.
    const estava = antes[0];

    // Era uma contestação: ela fica respondida, e a notificação diz isso.
    if (estava.moderacao_por === "contestacao") {
      await cliente.query(
        `UPDATE contestacoes SET resolvida_em = now(), aceita = $2, resposta = $3
          WHERE quiz_id = $1 AND resolvida_em IS NULL`,
        [id, decisao === "publicar", texto || null]
      );
    }

    const tipo = estava.moderacao_por === "contestacao"
      ? (decisao === "publicar" ? "contestacao-aceita" : "contestacao-negada")
      : decisao === "recusar" ? "recusado"
      : estava.situacao === "publicado" ? (texto ? "aviso" : null) // "manter no ar": só se houver recado
      : estava.moderacao_por === "denuncias" ? "devolvido"
      : "publicado";
    // Renomeado: o autor fica sabendo mesmo sem recado (e mesmo que o
    // quiz já estivesse no ar).
    const mensagem = texto || (novoTitulo ? padrao : null);
    const tipoFinal = tipo ?? (novoTitulo ? "aviso" : null);
    if (tipoFinal) await notificar(cliente, { quizId: id, tipo: tipoFinal, mensagem });

    await cliente.query("COMMIT");
    res.json({
      quiz: {
        id,
        situacao: decisao === "publicar" ? "publicado" : "recusado",
        ...(novoTitulo ? { titulo: novoTitulo } : {})
      }
    });
  } catch (erro) {
    await cliente.query("ROLLBACK");
    next(erro);
  } finally {
    cliente.release();
  }
});

/**
 * DELETE /api/moderacao/:id/perguntas/:perguntaId
 * body: { versao }
 *
 * O administrador tira do quiz uma pergunta imprópria — sem
 * precisar recusar o quiz inteiro por causa dela.
 *
 * APAGA, não bloqueia: pergunta bloqueada o dono desbloqueia quando
 * quiser, sem passar pela moderação, e a ofensiva voltaria ao jogo.
 *
 * A versão sobe (é uma edição) e volta na resposta, para a tela do
 * administrador continuar decidindo sobre o que ele está vendo.
 */
router.delete("/:id/perguntas/:perguntaId", async (req, res, next) => {
  const id = lerInteiro(req.params.id, { padrao: null, minimo: 1, maximo: 2147483647 });
  const perguntaId = lerInteiro(req.params.perguntaId, { padrao: null, minimo: 1, maximo: 2147483647 });
  const versao = lerInteiro(req.body?.versao, { padrao: null, minimo: 0, maximo: 2147483647 });

  if (id === null || perguntaId === null) return res.status(400).json({ erro: "Id inválido" });
  if (versao === null) return res.status(400).json({ erro: "Informe a versão que você revisou" });

  const cliente = await pool.connect();

  try {
    await cliente.query("BEGIN");

    const { rows: quiz } = await cliente.query(
      "SELECT versao FROM quizzes WHERE id = $1 FOR UPDATE",
      [id]
    );
    if (quiz.length === 0) {
      await cliente.query("ROLLBACK");
      return res.status(404).json({ erro: "Quiz não encontrado" });
    }
    if (quiz[0].versao !== versao) {
      await cliente.query("ROLLBACK");
      return res.status(409).json({ erro: "O autor editou o quiz depois que você abriu. Recarregue a fila." });
    }

    const { rowCount } = await cliente.query(
      "DELETE FROM perguntas WHERE id = $1 AND quiz_id = $2",
      [perguntaId, id]
    );
    if (rowCount === 0) {
      await cliente.query("ROLLBACK");
      return res.status(404).json({ erro: "Pergunta não encontrada" });
    }

    const { rows } = await cliente.query(
      `UPDATE quizzes
          SET versao = versao + 1,
              perguntas_suspeitas = array_remove(perguntas_suspeitas, $2)
        WHERE id = $1
        RETURNING versao,
                  (SELECT COUNT(*) FROM perguntas p WHERE p.quiz_id = $1 AND p.ativa)::int AS ativas`,
      [id, perguntaId]
    );

    await cliente.query("COMMIT");
    res.json({ quiz: { id, versao: rows[0].versao, ativas: rows[0].ativas } });
  } catch (erro) {
    await cliente.query("ROLLBACK");
    next(erro);
  } finally {
    cliente.release();
  }
});

export default router;
