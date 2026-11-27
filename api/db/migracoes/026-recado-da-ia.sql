-- ============================================================
-- 026 - O recado ao autor, já escrito pela IA
--
-- Ao decidir na fila, o administrador escreve um motivo para o autor
-- do quiz. A IA, que já sugere o que fazer (025), passa a escrever
-- também esse recado — de acordo com a própria sugestão. A tela
-- preenche o campo com ele: se o administrador concorda, só envia;
-- se não, edita.
-- ============================================================

ALTER TABLE denuncias ADD COLUMN recado TEXT CHECK (char_length(recado) <= 300);
ALTER TABLE quizzes ADD COLUMN recado_ia TEXT CHECK (char_length(recado_ia) <= 300);
