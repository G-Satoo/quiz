-- ============================================================
-- 028 - Notificações
--
-- O que a moderação decide sobre um quiz chegava ao autor só se ele
-- fosse olhar o perfil. Agora vira uma notificação: o sininho no topo
-- mostra quantas há sem ler, e a página de notificações guarda o
-- histórico, com o que dá para fazer a partir de cada uma.
--
-- O título do quiz é guardado como estava: o quiz pode ser apagado
-- (quiz_id vira nulo) e a notificação continua fazendo sentido.
--
-- tipo:
--   publicado     entrou no catálogo (pela IA ou por um moderador)
--   recusado      não entrou, ou foi tirado do catálogo pela moderação
--   em-revisao    a IA ficou em dúvida; um moderador vai olhar
--   tirado-do-ar  saiu do catálogo por denúncias, até um moderador olhar
--   devolvido     voltou ao catálogo depois das denúncias
--   aviso         continua no ar, mas a moderação deixou um recado
-- ============================================================

CREATE TABLE notificacoes (
  id          BIGSERIAL   PRIMARY KEY,
  usuario_id  INTEGER     NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  quiz_id     INTEGER     REFERENCES quizzes(id) ON DELETE SET NULL,
  quiz_titulo TEXT        NOT NULL,
  tipo        TEXT        NOT NULL CHECK (tipo IN
                ('publicado', 'recusado', 'em-revisao', 'tirado-do-ar', 'devolvido', 'aviso')),
  mensagem    TEXT        CHECK (char_length(mensagem) <= 400),
  criada_em   TIMESTAMPTZ NOT NULL DEFAULT now(),
  lida_em     TIMESTAMPTZ
);

-- A lista de uma pessoa, da mais nova para a mais antiga, e a
-- contagem das não lidas (o número do sininho).
CREATE INDEX notificacoes_da_pessoa ON notificacoes (usuario_id, criada_em DESC);
CREATE INDEX notificacoes_nao_lidas ON notificacoes (usuario_id) WHERE lida_em IS NULL;

-- Quem já tem quiz parado na moderação ganha a notificação disso.
INSERT INTO notificacoes (usuario_id, quiz_id, quiz_titulo, tipo, mensagem, criada_em)
SELECT q.usuario_id, q.id, q.titulo,
       CASE WHEN q.situacao = 'recusado' THEN 'recusado'
            WHEN q.moderacao_por = 'denuncias' THEN 'tirado-do-ar'
            ELSE 'em-revisao' END,
       left(q.moderacao_motivo, 400),
       COALESCE(q.moderacao_em, now())
  FROM quizzes q
 WHERE q.usuario_id IS NOT NULL
   AND q.situacao IN ('recusado', 'revisao');
