// ============================================================
// Notificações (migração 028)
//
// Quem decide algo sobre um quiz chama notificar(); quem lê é a
// rota /api/notificacoes. O texto que aparece na tela ("“X” foi
// publicado") é montado no navegador a partir do tipo: aqui só se
// guarda o que aconteceu, com o título do quiz e o recado.
// ============================================================

/**
 * Avisa o autor do quiz. `banco` é o pool ou o cliente de uma
 * transação (para a notificação nascer junto com a decisão, ou não
 * nascer). Quiz sem autor (conta apagada) não gera nada.
 */
export async function notificar(banco, { quizId, tipo, mensagem = null }) {
  await banco.query(
    `INSERT INTO notificacoes (usuario_id, quiz_id, quiz_titulo, tipo, mensagem)
     SELECT q.usuario_id, q.id, q.titulo, $2, left($3, 400)
       FROM quizzes q
      WHERE q.id = $1 AND q.usuario_id IS NOT NULL`,
    [quizId, tipo, mensagem?.trim() || null]
  );
}
