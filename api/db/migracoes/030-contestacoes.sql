-- ============================================================
-- 030 - Contestar uma recusa
--
-- O autor de um quiz recusado pode discordar: escreve por quê, e o
-- quiz volta para a fila do administrador (situação "revisao",
-- moderacao_por "contestacao"), numa aba própria. A resposta chega
-- como notificação.
--
-- Uma contestação por versão do quiz: depois que o administrador
-- responde, contestar de novo exige mudar o quiz (o que já o leva
-- de volta a rascunho). Sem isso, recusa e contestação poderiam ir
-- e voltar para sempre.
--
-- O motivo da recusa é guardado junto: é a ele que o autor responde.
-- ============================================================

CREATE TABLE contestacoes (
  id            BIGSERIAL   PRIMARY KEY,
  quiz_id       INTEGER     NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  usuario_id    INTEGER     REFERENCES usuarios(id) ON DELETE SET NULL,
  versao        INTEGER     NOT NULL,
  mensagem      TEXT        NOT NULL CHECK (char_length(mensagem) BETWEEN 10 AND 600),
  motivo_recusa TEXT,
  criada_em     TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolvida_em  TIMESTAMPTZ,
  aceita        BOOLEAN,
  resposta      TEXT
);

CREATE UNIQUE INDEX contestacao_por_versao ON contestacoes (quiz_id, versao);

-- Três notificações novas: contestação enviada, aceita, negada.
ALTER TABLE notificacoes DROP CONSTRAINT notificacoes_tipo_check;
ALTER TABLE notificacoes ADD CONSTRAINT notificacoes_tipo_check CHECK (tipo IN
  ('publicado', 'recusado', 'em-revisao', 'tirado-do-ar', 'devolvido', 'aviso',
   'contestacao-enviada', 'contestacao-aceita', 'contestacao-negada'));
