-- ============================================================
-- 032 - A IA sugere a resposta de uma contestação
--
-- Na fila, as outras abas já trazem o que a IA faria e o recado
-- pronto para o autor; a de contestações chegava em branco. Agora a
-- IA lê a recusa, o que o autor escreveu e o quiz, e sugere: aceitar
-- (o quiz vai como está) ou manter a recusa — dizendo ao autor o que
-- mudar, quando a explicação dele faz sentido mas o quiz precisa
-- refletir isso (quem joga só vê a pergunta).
--
-- analise: 'pendente' enquanto a IA lê (em segundo plano), 'pronta'
-- quando há sugestão, 'sem-ia' quando ela não conseguiu — e as
-- contestações de antes desta migração.
-- ============================================================

ALTER TABLE contestacoes
  ADD COLUMN analise    TEXT NOT NULL DEFAULT 'sem-ia'
                        CHECK (analise IN ('pendente', 'pronta', 'sem-ia')),
  ADD COLUMN decisao_ia TEXT CHECK (decisao_ia IN ('aceitar', 'manter')),
  ADD COLUMN sugestao   TEXT CHECK (char_length(sugestao) <= 300),
  ADD COLUMN recado     TEXT CHECK (char_length(recado) <= 300);
