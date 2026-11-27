// ============================================================
// Rotas de notificações
// Prefixo: /api/notificacoes
//
// Cada pessoa só enxerga e mexe nas próprias: todo WHERE leva o
// usuario_id da sessão. Notificação de outra pessoa responde 404,
// como se não existisse.
// ============================================================

import { Router } from "express";

import { pool } from "../../db/pool.js";
import { exigirLogin } from "../middlewares/autenticacao.js";
import { lerInteiro } from "../util/validacao.js";

const router = Router();

router.use(exigirLogin);

const MAX_LISTA = 100;

/**
 * Leu a notificação, leu o recado: o recado desses quizzes não volta
 * a aparecer no perfil nem na página do quiz (migração 029).
 */
async function recadosLidos(usuarioId, quizIds) {
  const ids = quizIds.filter((id) => id !== null);
  if (ids.length === 0) return;
  await pool.query(
    "UPDATE quizzes SET recado_dispensado = TRUE WHERE usuario_id = $1 AND id = ANY($2)",
    [usuarioId, ids]
  );
}

/**
 * GET /api/notificacoes?limite=20&nao_lidas=1
 *
 * As notificações, da mais nova para a mais antiga, com a situação
 * ATUAL do quiz (para a tela saber se ainda dá para editar, por
 * exemplo) e a contagem das não lidas — o número do sininho.
 */
router.get("/", async (req, res, next) => {
  try {
    const limite = lerInteiro(req.query.limite, { padrao: 30, minimo: 1, maximo: MAX_LISTA });
    const soNaoLidas = req.query.nao_lidas === "1";

    const [{ rows: notificacoes }, { rows: [contagem] }] = await Promise.all([
      pool.query(
        `SELECT n.id, n.tipo, n.quiz_id, n.quiz_titulo, n.mensagem, n.criada_em, n.lida_em,
                q.situacao AS quiz_situacao,
                -- Já contestou a recusa atual? (uma contestação por versão)
                EXISTS (SELECT 1 FROM contestacoes c
                         WHERE c.quiz_id = q.id AND c.versao = q.versao) AS ja_contestado
           FROM notificacoes n
           LEFT JOIN quizzes q ON q.id = n.quiz_id
          WHERE n.usuario_id = $1
            AND ($2::bool = FALSE OR n.lida_em IS NULL)
          ORDER BY n.criada_em DESC, n.id DESC
          LIMIT $3`,
        [req.usuarioId, soNaoLidas, limite]
      ),
      pool.query(
        "SELECT COUNT(*)::int AS nao_lidas FROM notificacoes WHERE usuario_id = $1 AND lida_em IS NULL",
        [req.usuarioId]
      )
    ]);

    res.json({ notificacoes, nao_lidas: contagem.nao_lidas });
  } catch (erro) {
    next(erro);
  }
});

/**
 * POST /api/notificacoes/lidas
 * body: { ids? }
 *
 * Marca como lidas as indicadas, ou todas se não vier lista.
 */
router.post("/lidas", async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body?.ids)
      ? req.body.ids.map((id) => lerInteiro(id, { padrao: null, minimo: 1, maximo: 2147483647 })).filter((id) => id !== null)
      : null;

    const { rows } = await pool.query(
      `UPDATE notificacoes SET lida_em = now()
        WHERE usuario_id = $1 AND lida_em IS NULL
          AND ($2::bigint[] IS NULL OR id = ANY($2))
        RETURNING quiz_id`,
      [req.usuarioId, ids]
    );
    await recadosLidos(req.usuarioId, rows.map((r) => r.quiz_id));

    res.json({ marcadas: rows.length });
  } catch (erro) {
    next(erro);
  }
});

/**
 * PATCH /api/notificacoes/:id
 * body: { lida: true | false }
 */
router.patch("/:id", async (req, res, next) => {
  try {
    const id = lerInteiro(req.params.id, { padrao: null, minimo: 1, maximo: 2147483647 });
    if (id === null) return res.status(404).json({ erro: "Notificação não encontrada" });
    if (typeof req.body?.lida !== "boolean") return res.status(400).json({ erro: "Diga se está lida ou não" });

    const { rows } = await pool.query(
      `UPDATE notificacoes SET lida_em = CASE WHEN $3 THEN COALESCE(lida_em, now()) END
        WHERE id = $1 AND usuario_id = $2
        RETURNING quiz_id`,
      [id, req.usuarioId, req.body.lida]
    );
    if (rows.length === 0) return res.status(404).json({ erro: "Notificação não encontrada" });
    if (req.body.lida) await recadosLidos(req.usuarioId, [rows[0].quiz_id]);

    res.json({ ok: true });
  } catch (erro) {
    next(erro);
  }
});

/** DELETE /api/notificacoes/:id */
router.delete("/:id", async (req, res, next) => {
  try {
    const id = lerInteiro(req.params.id, { padrao: null, minimo: 1, maximo: 2147483647 });
    if (id === null) return res.status(404).json({ erro: "Notificação não encontrada" });

    const { rowCount } = await pool.query(
      "DELETE FROM notificacoes WHERE id = $1 AND usuario_id = $2",
      [id, req.usuarioId]
    );
    if (rowCount === 0) return res.status(404).json({ erro: "Notificação não encontrada" });

    res.status(204).end();
  } catch (erro) {
    next(erro);
  }
});

export default router;
