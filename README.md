# Quiz

Quiz multiplayer ao vivo. O apresentador abre uma sala, as pessoas
entram pelo celular com um código, e as perguntas aparecem para
todo mundo ao mesmo tempo — com cronômetro e placar atualizando em
tempo real.

`Node 22` · `PostgreSQL 16` · `Redis 7` · `WebSocket` · `Docker Compose` · `Playwright` · `336 testes`

![testes](https://github.com/G-Satoo/quiz/actions/workflows/testes.yml/badge.svg)

![Catálogo de quizzes](docs/capturas/catalogo.png)

| O telão, esperando a turma | Fim da partida |
|---|---|
| ![Sala de espera com o código da sala](docs/capturas/sala-de-espera.png) | ![Pódio](docs/capturas/podio.png) |

| No celular de quem joga | O resultado de cada pergunta |
|---|---|
| <img src="docs/capturas/celular-pergunta.png" width="260" alt="Pergunta no celular"> | <img src="docs/capturas/celular-resultado.png" width="260" alt="Resultado no celular"> |

| A fila de moderação, com a triagem da IA | E o autor fica sabendo |
|---|---|
| ![Fila de moderação com as denúncias e a sugestão da IA](docs/capturas/moderacao.png) | ![Notificações do autor, com editar e contestar](docs/capturas/notificacoes.png) |

## O que dá para fazer

- **Jogar ao vivo.** Quem abre a sala também joga: responde na
  própria tela de apresentar e entra no placar (ou marca **Só
  apresentar** ao montar a partida, para só conduzir — projetando
  para uma turma, por exemplo). Os outros entram pelo celular
  digitando o código da sala ou escolhendo-a na lista de salas
  abertas. A partida anda sozinha: cronômetro do servidor, o
  resultado de cada pergunta por 8 segundos (com a contagem até a
  próxima), bônus por acertos seguidos e pódio no fim. Durante a pergunta, cada um vê quem está jogando — com
  o rosto de cada um, como no catálogo, e quem tem conta abre o
  cartãozinho do perfil — e quantos já responderam; dá para trocar de resposta até o tempo
  acabar (quando todo mundo já respondeu, a pergunta ainda fica 3
  segundos aberta, para quem respondeu por último também poder
  trocar). O placar só aparece no pódio. Quem chega com a partida andando assiste à pergunta
  que está no ar e joga a partir da próxima. Depois do pódio, a sala
  volta para a espera: "Nova partida nesta sala" joga de novo com quem
  ficou.
- **Mandar na sala.** Quem apresenta muda a sala sem fechá-la e sem
  a turma ter de digitar outro código, pelo **⚙ Configurar sala**: troca
  o quiz e quantas perguntas e segundos ele terá, se também joga, o
  máximo de jogadores e se a sala é pública ou privada — entre uma
  partida e outra (ninguém que já está dentro é tirado por isso). E
  **bane** quem não devia estar ali — o ✕ na ficha da sala de espera,
  ou a lista do **⚙ Sala** com a partida andando, que é a única coisa
  que quem apresenta faz durante as perguntas: a pessoa sai na hora,
  sai do placar e da pergunta no ar, e não entra de novo naquela sala
  (com conta, pela conta; sem conta, pela aba e pelo apelido). Dá
  para desfazer no mesmo painel.
- **A sala não depende de quem a abriu.** Recarregar o telão volta
  para a mesma sala. Quem apresenta e sai — pelo **Sair da sala**, ou
  sumindo por mais de 30 segundos — passa a sala para quem chegou
  primeiro, com conta ou sem: o celular dessa pessoa vira a tela de
  apresentar, e ela continua jogando com os mesmos pontos. Sem
  ninguém na sala, ela fecha.
- **Sem conta também.** Jogar nunca pediu conta, e agora abrir sala
  também não: na página do quiz, quem não tem conta diz o nome com
  que aparece na sala e apresenta (e joga) normalmente — só quizzes
  do catálogo, e os pontos não vão para o ranking. Dá até para montar
  um quiz no editor e **jogar com ele na hora, sem salvar** ("Jogar
  agora"): a sala abre privada, com senha, e o quiz some quando ela
  fecha — nada dele vai para o banco, nem a partida. Salvar é só com
  conta: o editor avisa que o quiz fica só naquela aba, e salvar (ou
  sair com ele montado) abre a janela de criar a conta ali mesmo, sem
  perder o que está na tela.
- **Achar uma sala.** O botão **Salas abertas**, no topo do catálogo,
  abre a lista de todas as salas: quem apresenta, quantos entraram e
  quantos cabem ("3/10", ou "Cheia"), se está na espera ou jogando, e
  quem pode entrar: **pública** (um clique) ou **privada**, que tem
  sempre senha. O código do telão é o atalho para achar a sala
  depressa — numa privada, quem chega por ele também digita a
  senha. Entrar com o código é uma opção da mesma tela.
- **Criar quizzes**, à mão ou com IA (Claude, Gemini ou qualquer
  provedor compatível com a API da OpenAI). O tema do quiz é fixo, e gerar
  de novo traz perguntas novas, sem repetir as que já existem.
- **Catálogo público moderado.** Um quiz só entra no catálogo
  depois que a IA lê perguntas e capa; ela também define a
  categoria. Antes de recusar dizendo que uma resposta está errada,
  ela responde a pergunta de novo, às cegas: se não confirmar, o quiz
  vai para um moderador com "não consegui confirmar", e não com
  "o autor errou". Quem joga pode denunciar: a IA faz a triagem (arquiva o
  que não procede, aponta a pergunta suspeita) e três denúncias
  tiram o quiz do ar até um administrador decidir. A fila de
  moderação traz a sugestão da IA e um recado pronto para o autor —
  também quando o autor contesta uma recusa: a IA lê o que ele
  escreveu e sugere aceitar, ou manter dizendo o que mudar. Um
  quiz que só envelheceu ("Seleção brasileira de hoje", feito em 2024)
  não tem o gabarito mudado: a IA propõe datar o título, e o
  administrador renomeia e devolve ao catálogo. E, para não
  acontecer de novo, título ou descrição com "hoje", "atual" ou
  "agora" não vão ao catálogo: o editor avisa e sugere uma data.
- **Notificações.** O autor fica sabendo, pelo sininho, quando o quiz
  é publicado, recusado, tirado do ar ou devolvido, e pode corrigir
  e mandar de novo ou contestar a decisão. Um quiz devolvido para
  correção só deixa mudar as perguntas: título, descrição e capa
  ficam como estão.
- **Montar a partida por tempo**: 30 minutos, 1 hora, 2 horas, ou
  ajustando quantas perguntas e quantos segundos cada uma.
- **Ranking** do dia, da semana e de todos os tempos, só entre quem
  joga com conta — com travas contra inflar pontos.
- **Perfil** com foto, imagem de fundo, bio, cor, recordes e o
  histórico das partidas; publicar como anônimo, recuperar senha e
  apagar a conta. O nome da conta é único e é com ele que se entra
  nas salas.

## O que é

Um projeto de estudo sobre **tempo real**: conexão que fica aberta
e empurra dados para a tela sem o navegador pedir.

O quiz foi escolhido porque, nele, o tempo real não é enfeite. Num
quadro de tarefas dá para atualizar a tela de 5 em 5 segundos e
quase ninguém nota. Numa partida, não: se o cronômetro de um
jogador estiver 2 segundos adiantado, o jogo está quebrado. Isso
obriga a resolver as perguntas difíceis de verdade —
quem é dono do tempo, o que acontece com quem cai e volta, e como
mandar a mesma coisa para 50 pessoas ao mesmo tempo.

## Como rodar

Precisa de Node 22+ e Docker.

```bash
docker compose up -d          # Postgres, Redis e Adminer
cd api
cp .env.example .env
npm install
npm run migrar                # cria as tabelas
npm run semear                # a conta de demonstração e um rascunho dela
npm run semear:catalogo       # 30 quizzes, jogadores, partidas e uma fila de moderação (opcional)
npm run semear:salas          # salas abertas de exemplo, para ver o lobby (opcional)
npm run simular:sala          # uma sala jogando sem parar, com robôs (opcional, com o site ligado)
npm run dev                   # site em http://localhost:3003
```

A conta de demonstração é **demo@quiz.dev** / **demo12345**. Para
ela moderar denúncias: `npm run admin -- demo@quiz.dev`.

O `semear:catalogo` também cria jogadores (`jogador1@quiz.dev` a
`jogador30@quiz.dev`, com a mesma senha) e deixa a fila de moderação
com um exemplo em cada aba: um quiz que a IA mandou para revisão
(da Lara, `jogador15`), um tirado do ar por três denúncias (do
Bruno, `jogador20`), uma pergunta ambígua em que a recusa perguntou
ao autor o que ele quis dizer e ele respondeu contestando (do Enzo,
`jogador16`) e um no ar com uma denúncia que procede. Entrar com
esses autores mostra as notificações do outro lado. Para refazer só
esses exemplos, sem mexer no resto do catálogo:
`npm run semear:fila`.

As datas inventadas contam a partir do dia em que o script rodou:
num outro dia, o ranking de **Hoje** aparece vazio e os acessos da
semana vão ficando velhos. Rode `npm run semear:catalogo` de novo
para atualizar: ele refaz os quizzes do catálogo de demonstração e
apaga quiz sem nenhuma pergunta; os outros ficam como estão. O
`semear` também pode rodar de novo: ele
reaproveita a conta demo e refaz só o rascunho de exemplo.

O `semear:salas` abre uma sala de cada tipo: pública na espera com
gente, pública vazia, pública cheia, duas privadas (a senha sai no
terminal) e uma já jogando (parada: ninguém a apresenta).
Se a conta demo tiver um rascunho, abre também uma sala dele, que
aparece sem o título. Elas ficam abertas por 6 horas; rodar de novo
refaz.

O `simular:sala` deixa uma sala de verdade funcionando: abre "Sistema
Solar", conecta um apresentador e cinco jogadores-robô pelo WebSocket
e joga partida atrás de partida — os robôs respondem e acertam a maior
parte, o apresentador avança sozinho e, depois do pódio, começa outra.
Dá para entrar pelo lobby a qualquer hora e jogar junto. Ctrl+C para;
a sala fecha junto.

### Configurar uma IA (opcional)

O projeto roda sem IA nenhuma. Com `IA_PROVEDOR=falso`, o padrão do
`.env.example`, tudo funciona sem chave: "Gerar com IA" devolve
perguntas de exemplo e a moderação aprova qualquer quiz. É assim que
os testes automáticos rodam.

Para ver a IA de verdade (gerar perguntas, conferir respostas,
moderar o que é publicado e fazer a triagem das denúncias), use a
**sua** conta em um destes provedores. A chave vai só no `api/.env`,
que está no `.gitignore` e nunca vai para o repositório. O
`api/.env.example` é só o modelo, sem chave nenhuma.

| `IA_PROVEDOR` | O que é | Precisa de |
|---|---|---|
| `falso` | Sem IA (padrão) | nada |
| `gemini` | Google Gemini | chave grátis em [aistudio.google.com/apikey](https://aistudio.google.com/apikey), com cota diária |
| `claude` | Claude, da Anthropic | chave em [console.anthropic.com](https://console.anthropic.com), paga por uso |
| `openai-compativel` | Qualquer serviço no formato da OpenAI: Groq, OpenRouter, Ollama... | o endereço do serviço e, se ele pedir, uma chave |

Exemplos de `api/.env`. Escolha um e reinicie o servidor
(`npm run dev`):

```bash
# Gemini
IA_PROVEDOR=gemini
IA_CHAVE=sua-chave-do-gemini
IA_MODELO=gemini-3.6-flash
```

```bash
# Claude (sem IA_MODELO, usa claude-opus-5-5)
IA_PROVEDOR=claude
IA_CHAVE=sua-chave-da-anthropic
```

```bash
# Groq (tem camada grátis; o modelo é um da lista deles)
IA_PROVEDOR=openai-compativel
IA_URL_BASE=https://api.groq.com/openai/v1
IA_CHAVE=sua-chave-do-groq
IA_MODELO=nome-de-um-modelo-do-groq
```

```bash
# Ollama: a IA roda no seu computador, sem conta, sem chave e sem cota
# (instale em ollama.com e baixe um modelo: ollama pull llama3.2)
IA_PROVEDOR=openai-compativel
IA_URL_BASE=http://localhost:11434/v1
IA_MODELO=llama3.2
```

O que muda com cada um é a qualidade e a velocidade: modelos
pequenos (Ollama num PC comum, por exemplo) erram mais na moderação
e na conferência das respostas. Se a cota acabar ou a IA estiver fora
do ar, o site avisa e não publica nada sem análise; as denúncias
continuam entrando, sem a triagem.

**Recuperar senha** não envia e-mail (não há provedor configurado):
o link aparece no log do servidor.

As portas fogem do padrão de propósito, para este projeto e o
[atalho](https://github.com/G-Satoo/atalho) rodarem ao mesmo tempo:
Postgres em 5437, Redis em 6382, API em 3003, Adminer em 8082.

## Decisões

**Jogador não tem conta.** Conta é só de quem cria e apresenta.
Quem joga entra com um código e um apelido. Exigir cadastro para
jogar mataria o produto — ninguém cria conta no meio de uma
apresentação.

**Perguntas em tabelas, não em JSONB.** Daria para guardar as
perguntas como JSON dentro do quiz, com menos tabelas e menos
JOIN. Mas aí o banco deixaria de conseguir responder "qual
alternativa foi mais escolhida nas partidas?" e de impedir uma
pergunta sem resposta certa. JSONB serve bem para o que você só lê
inteiro; aqui vamos consultar por dentro o tempo todo.

**Uma alternativa correta por pergunta, garantido pelo banco.** Um
índice único *parcial* — `UNIQUE (pergunta_id) WHERE correta` —
vale só para as linhas marcadas como certas. A aplicação também
valida, com mensagem em português, mas a garantia final é do banco:
validação na aplicação não protege contra um bug futuro nem contra
quem insere dado na mão.

**Salvar as perguntas é uma transação.** O editor manda o conjunto
inteiro de uma vez (`PUT /api/quizzes/:id/perguntas`), e a rota
apaga tudo e reinsere dentro de `BEGIN`/`COMMIT`. Sem isso, um erro
na décima pergunta deixaria o quiz com as nove primeiras e o resto
perdido — pior do que ter falhado inteiro.

**Estado da partida no Redis, resultado no Postgres.** Durante o
jogo o estado muda a cada segundo e some quando acaba; gravar isso
em disco seria desperdício. O que merece o Postgres é o resultado
final. E estado em memória do processo não serviria: reiniciar a
API no meio de uma partida zeraria o placar de 40 pessoas — com
`--watch` ligado, isso aconteceria a cada arquivo salvo.

**`ws` e não Socket.IO.** O Socket.IO é popular porque esconde o
WebSocket atrás de uma camada própria, com reconexão e salas
prontas. Mas ele não é WebSocket — é outro protocolo por cima, e
quem aprende por ele não aprende o que está acontecendo. Como o
objetivo aqui é entender tempo real, as salas e a reconexão são
escritas à mão. São menos linhas do que parece.

**A conexão leva um ping a cada 30 segundos.** Uma conexão TCP
pode morrer sem avisar: o celular entra no elevador, o wi-fi cai,
o notebook dorme. Para o servidor o socket continua "aberto", e o
jogador fica eternamente na lista de presentes de uma sala que
abandonou. Quem não responde ao ping é desconectado.

**A IA é um fornecedor trocável, não uma dependência.** O resto do
sistema conhece uma função só, `gerarPerguntas()`; quem fala com o
Google, com um serviço compatível com a OpenAI ou com nada fica
atrás dela, e a escolha é do `.env`. Preço, nome de modelo e
limite gratuito mudam a cada poucos meses — quando mudar, troca
uma linha de configuração. E os testes rodam com o provedor
`falso`: sem chave, sem cota, sem internet, sem resposta
diferente a cada execução. Um teste que depende de um modelo de
linguagem não testa o seu código, testa o humor do modelo
naquele dia.

**Nada do que o modelo devolve é confiável.** A saída passa pelo
mesmo `validarPerguntas()` de uma pergunta digitada à mão, e vai
para o **rascunho** do editor, nunca para o banco: o modelo
inventa fato com a mesma convicção com que acerta, e aqui isso é
grave — marcar a alternativa errada como correta só apareceria
com a sala inteira respondendo. Quem publica é a pessoa, depois
de ler.

**A chamada à IA acontece no servidor.** Se a tela chamasse o
provedor direto, a chave precisaria estar no JavaScript da
página, e qualquer pessoa a leria no inspetor. Somado a isso:
limite de gerações por usuário (um laço de repetição esvaziaria a
cota de madrugada) e cache por tema — o segundo pedido igual não
gasta nada.

**Nada é entregue direto a um socket: tudo passa pelo pub/sub do
Redis.** Os sockets abertos vivem na memória do processo, então,
com mais de uma instância no ar, os jogadores de uma mesma sala
se espalham entre elas — e um aviso entregue localmente nunca
alcança quem está do outro lado. Isso aconteceu de verdade aqui,
com dois `npm run dev` abertos em portas diferentes: o
apresentador via zero jogadores enquanto o jogador se via na
sala, sem nenhum erro no log. Agora quem quer falar com a sala
publica no Redis e todas as instâncias entregam aos seus. Quem
publica também recebe de volta — um caminho só, igual para
todos, em vez de duas implementações do mesmo comportamento.

**O servidor é dono do tempo.** O cronômetro que aparece na tela
é desenho. A hora em que a pergunta abriu fica no Redis, e é
contra ela que cada resposta é medida. Se o relógio do cliente
mandasse, bastaria adiantá-lo para responder sempre em primeiro.

**A resposta certa não sai do servidor antes da hora.** A
pergunta é transmitida sem dizer qual alternativa é a correta —
mandar e "esconder na tela" entregaria o gabarito para quem
abrisse o inspetor do navegador. É um `.map` de uma linha, e tem
um teste só para ele.

**Dá para trocar de resposta até a pergunta fechar**, e vale a
última (com o tempo dela, para os pontos de velocidade). Trocar não
dá vantagem: ninguém sabe se acertou antes de a pergunta fechar, e
aí é para todo mundo junto. Quando todo mundo já respondeu, a
pergunta não fecha no clique de quem respondeu por último: fica uma
folga de 3 segundos (`FOLGA_TODOS_RESPONDERAM_MS`), e o cronômetro
das telas pula para ela. A folga conta de quando o último respondeu
e não recomeça a cada troca — ninguém segura a sala trocando sem
parar.

**O placar só aparece no fim.** Entre as perguntas, cada um vê se
acertou e qual era a certa — e nada mais: nem pontos, nem placar, nem
quantos escolheram cada alternativa (numa sala pequena, isso diria
quem errou).

**Cair não é sair.** Quem perde a conexão no meio da partida
continua na sala, marcado como desconectado, e volta com a
pontuação intacta mandando de volta o id que recebeu. Se a queda
apagasse a pessoa, reconectar seria recusado por "apelido em uso"
— pelo próprio fantasma dela. E volta para onde a sala está: a
pergunta no ar (com o tempo que sobra e a escolha que já tinha
feito) ou o resultado no telão — e não para a tela de entrada,
esperando a pergunta seguinte. Na sala de espera, ao contrário,
quem fecha a aba some: ninguém quer um saguão cheio de gente que
desistiu.

**A partida anda sozinha; quem apresenta só bane.** Os pontos
dependem do tempo de cada um, então ninguém mexe no tempo dos outros:
a pergunta fecha sozinha (quando o cronômetro acaba, ou 3 segundos
depois de todo mundo responder), o resultado fica 8 segundos na tela
e a próxima abre — depois da última, o pódio. Não há “Encerrar
pergunta”, “Próxima” nem “Encerrar partida” — quem apresenta e está
na frente não termina a partida ali —, e a sala (quiz, acesso,
limite) só muda entre uma partida e outra. Os dois relógios (fechar
a pergunta, avançar do resultado) vivem no processo, e um restart do
servidor os perde: ele os religa sozinho, pelo que está no Redis,
quando alguém volta à sala.

**Configurar a sala é HTTP; banir é WebSocket.** Mudar o quiz, o
acesso ou o limite acontece uma vez e tem resposta — o erro (quiz
fora do catálogo numa sala pública, mais perguntas do que o quiz tem)
aparece na própria janela —, então é `PATCH /api/salas/:codigo`, que
depois avisa a sala. Banir é um comando da partida, como avançar, e
fecha a conexão de quem saiu na instância que a tiver. Trocar de um
quiz para outro e voltar não infla o "mais acessados": cada quiz
conta um acesso por sala.

**Quem apresenta joga como os outros.** É o padrão de quem abre a
sala pelo site: entra na lista com o nome da conta e responde pela
mesma conexão de apresentar, com o mesmo cronômetro dos outros. Como
não controla o tempo de ninguém e não vê a certa antes da hora (o
telão mostra a pergunta como o celular, e a API só entrega o gabarito
ao autor), a partida conta no ranking dele — a não ser que o quiz seja
dele, como para qualquer autor.

**O apresentador cair não derruba a sala.** Ele tem 30 segundos
para voltar (o telão guarda a sala na aba, e recarregar volta para
ela). Antes a sala era encerrada na hora, e isso tornava o sistema
frágil de um jeito difícil de diagnosticar: um restart do servidor
em desenvolvimento congelava a tela dele sem aviso enquanto a sala
seguia viva. Quem não volta passa a sala adiante: para quem chegou
primeiro entre os jogadores conectados. Se essa pessoa não abrir a
tela de apresentar a tempo, a sala passa para a seguinte; sem
ninguém, fecha.

**O quiz montado na hora fica com a sala, e só com ela.** Quem não
tem conta manda o quiz inteiro no pedido de abrir a sala; o servidor
o confere com as mesmas regras de salvar um quiz e o guarda no Redis,
junto da sala, com o mesmo prazo dela. A partida o lê de lá (e não do
Postgres) e, no fim, não grava resultado — não há quiz no banco para
apontar, e "nunca é salvo" vale também para as partidas. Como ninguém
da moderação o viu, a sala é privada, com senha: a regra dos
rascunhos.

**Quem apresenta é reconhecido pela conta ou pela chave da sala.**
Abrir uma sala devolve uma chave secreta (no Redis fica só o hash
dela), que a tela de apresentar guarda na aba e mostra ao servidor —
no WebSocket, e no cabeçalho `X-Chave-Sala` para configurar a sala.
É o que deixa abrir sala sem conta, e o que se entrega a quem herda a
sala: a chave de quem saiu deixa de valer, e a tela dele não a
reassume. Com conta, a conta também serve. Sem conta, o limite de
salas abertas é por endereço, e o lobby não mostra o nome de quem
apresenta (o apelido de um visitante não passou por moderação).

**A origem do WebSocket é conferida no handshake.** O navegador
**não** aplica a política de mesma origem a WebSocket: qualquer
site consegue abrir uma conexão com a sua API. Como o cookie de
sessão vai junto no handshake, sem essa checagem um site qualquer
abriria uma conexão autenticada como você.

## Testes

```bash
cd api
npm test                 # unidade, não precisa de banco

docker compose --profile teste up -d db-teste redis-teste
npm run test:integracao  # contra Postgres e Redis de verdade

npx playwright install chromium   # só na primeira vez
npm run test:e2e         # um navegador joga uma partida e modera pelas telas
```

Os de integração sobem o Express numa porta aleatória e falam com
ele por HTTP, passando por middleware, cookie e SQL. O banco de
teste nasce vazio a cada restart e são os próprios testes que
aplicam as migrações — o que prova, toda execução, que elas rodam
do zero.

Há um arquivo dedicado (`tests/integracao/banco.test.js`) para as
garantias que o **banco** dá sozinho, falando SQL direto, sem
passar pela API: são as regras que continuam valendo mesmo que um
bug escape da validação.

O teste de ponta a ponta (`tests/e2e/`) existe por causa de um
defeito real: a tela do jogador só aceitava resposta na primeira
pergunta de cada partida, e os testes de integração passavam todos —
eles falam com o servidor, e o erro estava no JavaScript da página.
Agora um navegador de verdade abre o telão e o celular, e joga até
o pódio. Outro teste recarrega o celular no meio de uma pergunta (e
confere que ele volta para ela), confere que o telão não tem como
encerrar a pergunta nem a partida — o ⚙ Sala, no meio, só lista quem
banir — e joga até o pódio. Um
terceiro abre uma sala privada com senha e entra nela pelo lobby. E
outro faz quem apresenta jogar pelo telão (responde e vê "Você
acertou!"), bane um jogador pelo ✕ (o celular dele volta à entrada com
o motivo) e troca o quiz pelo painel, com o mesmo código. Mais um
recarrega o telão (volta para a sala), sai dela e vê o celular de
quem chegou primeiro virar a tela de apresentar. E os de quem não tem
conta: abrir sala pela página do quiz e voltar a ela depois do F5;
montar um quiz no editor, tentar sair, salvar criando a conta na
janela; montar um quiz e jogar na hora, sem salvar (um amigo entra
com o código e a senha); e sair sem salvar.

O mesmo vale para a moderação (`tests/e2e/moderacao.test.js`): o
aviso do editor enquanto se digita “hoje”, a contestação enviada pela
notificação, a fila do administrador com a caixa da contestação, a
sugestão e o recado da IA, o título datado que devolve o quiz ao
catálogo e a recusa por gabarito que a segunda verificação não
confirmou. Cada pessoa é um navegador separado, com a própria conta.

## API

Ler o catálogo, o ranking e os perfis é público. Criar, editar,
apresentar e denunciar exigem o cookie de sessão.

**Contas**

| Método | Rota | O que faz |
|---|---|---|
| `POST` | `/api/usuarios` | Cria a conta e já deixa logado |
| `GET` | `/api/usuarios/eu` | Quem está logado |
| `PATCH` | `/api/usuarios/eu` | Nome, bio e cor (nome e bio passam pela IA) |
| `DELETE` | `/api/usuarios/eu` | Apaga a conta (pede a senha) |
| `GET` | `/api/usuarios/eu/perfil` | O perfil com os números de quem está logado |
| `GET` | `/api/usuarios/eu/partidas` | As últimas partidas jogadas |
| `PUT` `DELETE` | `/api/usuarios/eu/foto`, `/eu/banner` | Foto e imagem de fundo (moderadas) |
| `GET` | `/api/usuarios/:id` | Perfil público, sem e-mail |
| `POST` `DELETE` | `/api/sessoes` | Login e logout |
| `POST` | `/api/senhas/esqueci`, `/redefinir` | Recuperação de senha por link de uso único |

**Quizzes**

| Método | Rota | O que faz |
|---|---|---|
| `GET` | `/api/quizzes` | O catálogo (`?categoria=`, `?autor=`, `?meus=1`) |
| `POST` | `/api/quizzes` | Cria o quiz com as perguntas, numa transação |
| `GET` | `/api/quizzes/:id` | O quiz inteiro (gabarito só para o dono) |
| `PATCH` | `/api/quizzes/:id` | Título e descrição (só rascunho) |
| `DELETE` | `/api/quizzes/:id` | Apaga (só o que ainda não é do catálogo) |
| `PUT` | `/api/quizzes/:id/perguntas` | Substitui todas as perguntas |
| `PATCH` | `/api/quizzes/:id/perguntas/:perguntaId` | Tira ou devolve uma pergunta à partida |
| `PUT` `DELETE` `GET` | `/api/quizzes/:id/capa` | A capa, enviada como arquivo |
| `POST` | `/api/quizzes/:id/copia` | Duplica para a sua conta |
| `POST` | `/api/quizzes/:id/publicar` | Pede aprovação: a IA analisa e decide |
| `POST` | `/api/quizzes/:id/denuncias` | Denuncia um quiz do catálogo |
| `POST` | `/api/geracao/perguntas` | Gera perguntas por IA para o rascunho |
| `POST` | `/api/geracao/conferir` | A IA confere o gabarito de uma pergunta |

**Partidas, ranking e moderação**

| Método | Rota | O que faz |
|---|---|---|
| `POST` | `/api/salas` | Abre uma sala ao vivo e devolve o código e a `chave` de quem apresenta (`publica`, `limite` de jogadores, `apresentador_joga` — verdadeiro por padrão; sala privada exige `senha`; sem conta, exige `apelido` e só abre quiz do catálogo). No lugar de `quiz_id`, aceita o quiz inteiro (`quiz: { titulo, perguntas }`): montado na hora, ele fica só com a sala, privada |
| `PATCH` | `/api/salas/:codigo` | Quem apresenta (pela conta, ou pela chave no cabeçalho `X-Chave-Sala`) muda a sala entre uma partida e outra: `quiz_id`, `quantidade`, `segundos`, `apresentador_joga`, `publica`/`senha` e `limite` |
| `POST` | `/api/salas/:codigo/senha` | Confere a senha de uma sala privada pelo código |
| `GET` | `/api/salas` | Pública: o lobby, com as salas abertas e quem pode entrar em cada uma |
| `POST` | `/api/salas/lobby/:id/entrar` | Troca uma sala do lobby pelo código (a privada, só com a senha certa) |
| `GET` | `/api/salas/:codigo` | Pública: confere se a sala existe |
| `GET` | `/api/ranking/hoje`, `/semana`, `/sempre` | Os dez que mais pontuaram no período |
| `GET` | `/api/moderacao/fila` | O que espera decisão do administrador |
| `POST` | `/api/moderacao/:id` | O administrador aprova ou recusa (ao aprovar, pode renomear: `titulo`) |
| `GET` | `/health` | Estado da API, do banco e do Redis |

## Telas

Servidas pela própria API, em `web/` — HTML, CSS e JavaScript sem
etapa de build:

| página | para quem |
|---|---|
| `/` | o catálogo; e, para quem apresenta, o telão da partida |
| `/quiz.html` | a página de um quiz: sobre, ficha e recomendações; o "Abrir sala" abre a janela onde se monta a partida |
| `/editor.html` | criar e editar o quiz e gerar perguntas com IA |
| `/jogar.html` | quem joga: código, apelido e as respostas |
| `/perfil.html` | o seu perfil (ou o público, com `?id=`) |
| `/moderacao.html` | link antigo: abre a fila do administrador, que agora é uma janela no catálogo e no perfil |
| `/notificacoes.html` | o histórico do que a moderação decidiu sobre os seus quizzes (o sininho do topo mostra as novas) |
| `/redefinir.html` | esqueci a senha |

## WebSocket

Endereço: `ws://localhost:3003/ws` — a mesma porta da API, porque
um WebSocket **começa como uma requisição HTTP** pedindo "upgrade"
para outro protocolo. Do ponto de vista do sistema, é a mesma
conexão de sempre.

Mensagens são JSON com um campo `tipo`.

**Do cliente:**

| mensagem | quem manda |
|---|---|
| `{ tipo: "apresentar", codigo, chave? }` | quem apresenta, identificado pelo cookie de sessão ou pela chave da sala |
| `{ tipo: "entrar", codigo, apelido, jogadorId?, senha? }` | o jogador (o id retoma o lugar numa reconexão; sala privada pede a senha) |
| `{ tipo: "comecar" }` | o dono inicia a partida |
| `{ tipo: "responder", alternativaId }` | o jogador responde (e quem apresenta, se também joga, pela mesma conexão) |
| `{ tipo: "nova-partida" }` | depois do pódio, o dono chama todos de volta à sala de espera |
| `{ tipo: "banir", jogadorId }` | o dono tira alguém da sala, e de vez |
| `{ tipo: "desbanir", jogadorId }` | o dono desfaz um banimento |
| `{ tipo: "deixar-sala" }` | o dono sai: a sala passa para o próximo (ou fecha) |
| `{ tipo: "avaliar", nota }` | o jogador dá nota ao quiz, depois do fim |

**Do servidor:**

| mensagem | quando |
|---|---|
| `{ tipo: "bem-vindo", papel, sala, ... }` | entrou com sucesso |
| `{ tipo: "jogadores", jogadores: [...] }` | a lista mudou (cada um com `online`) |
| `{ tipo: "pergunta", enunciado, alternativas, segundos }` | uma pergunta abriu (a quem volta à sala, também, com o tempo que sobra e `suaResposta`; a quem chegou no meio dela, com `espectador: true`) |
| `{ tipo: "respondeu", quantos, total, fechaEm? }` | alguém respondeu; quando todo mundo já respondeu, vem `fechaEm` (segundos até a pergunta fechar) |
| `{ tipo: "sua-resposta", acertou, ganhos, bonus, sequencia }` | o resultado daquele jogador, só para ele |
| `{ tipo: "resultado", distribuicao, placar, proximaEm }` | a pergunta fechou; a próxima (ou o pódio) vem sozinha em `proximaEm` segundos |
| `{ tipo: "fim", placar }` | acabou a partida (e a sala volta para a espera) |
| `{ tipo: "sala-de-espera" }` | o dono chamou todos para outra partida na mesma sala |
| `{ tipo: "sala-atualizada", sala }` | o dono mudou a sala pelo painel (o quiz, o acesso, o limite) |
| `{ tipo: "banidos", banidos: [...] }` | só para o dono: quem está banido (também vem no `bem-vindo` dele) |
| `{ tipo: "voce-apresenta", codigo, chave }` | quem apresentava saiu, e a sala passou para este jogador (com a chave nova) |
| `{ tipo: "saiu-da-sala" }` | o dono saiu (resposta ao `deixar-sala`) |
| `{ tipo: "sala-encerrada" }` | o apresentador não voltou |
| `{ tipo: "erro", codigo, mensagem }` | deu errado (e a conexão fecha com 1008 — inclusive `banido`, para quem foi tirado da sala) |

## Pontuação e ranking

- Um acerto vale metade fixa e metade pela velocidade, e o total é
  pesado pelo tempo da pergunta: 10 segundos valem até 1.000 pontos;
  60 segundos, até 408. Quem mede o tempo é o servidor.
- Acertar seguido dá bônus: +10% no segundo acerto consecutivo, até
  +50% no sexto. Errar ou não responder zera a sequência.
- O ranking só soma partidas de **quiz do catálogo**, jogadas **com
  conta**. O autor não pontua no próprio quiz, e só a primeira partida
  do dia em cada quiz conta — repetir um quiz decorado não rende pontos.
- O dia e a semana viram à meia-noite de Brasília.

## Deploy

O `Dockerfile` da raiz monta uma imagem com a API e as telas:

```bash
docker build -t quiz .
docker run -p 3003:3003 --env-file api/.env quiz
```

O `render.yaml` descreve o deploy no [Render](https://render.com)
(serviço web, Postgres e Redis, no plano gratuito): no painel, **New
> Blueprint** e escolha este repositório. A chave da IA é preenchida
lá, nunca no repositório.

## Roteiro

| fase | o que entra | situação |
|---|---|---|
| 1 | contas, quizzes, perguntas, testes, CI | **pronta** |
| 2 | sala ao vivo, código de entrada, WebSocket, lista de quem entrou, lobby de salas públicas e privadas | **pronta** |
| 3 | a partida: pergunta, cronômetro autoritativo, respostas, placar | **pronta** |
| 4 | pub/sub entre instâncias, reconexão de quem cai, partida que segue depois de um restart do servidor, sala que passa adiante quando quem apresenta sai | **pronta** |
| 5 | catálogo, geração e moderação por IA, capas, denúncias | **pronta** |
| 6 | ranking, perfil, histórico, pódio, recuperação de senha, autor anônimo | **pronta** |
| 7 | triagem das denúncias pela IA, fila de moderação com sugestão e recado, notificações, contestar uma recusa, modo correção | **pronta** |
| 8 | envio de e-mail de verdade (e com ele a confirmação do e-mail), relatório pós-partida para o apresentador | a seguir |

## Estrutura

```
api/
  db/
    migracoes/      001 a 020, aplicadas em ordem por migrar.js
    migrar.js       runner com transação e lock
    pool.js
  scripts/          semear, semear-catalogo, tornar-admin, capturas
  src/
    rotas/          usuarios, sessoes, senhas, quizzes, salas,
                    geracao, ranking, moderacao
    servicos/       ia, moderacao, capa, imagem, senha, sessao
    tempo-real/     servidor-ws, partida, salas, pontuacao, transmissao
    middlewares/    autenticacao, limite (rate limit)
    util/           validacao, codigo
    server.js
  tests/            unidade, integracao/ e e2e/
web/                as telas (HTML, CSS e JS sem build)
docs/capturas/      as imagens deste README
Dockerfile
render.yaml
docker-compose.yml
```
