// ============================================================
// Enche o catálogo para ver como a página se comporta cheia
//
// Rode com:  npm run semear:catalogo
//
// O que faz, nesta ordem:
//
//   1. Apaga TODO quiz sem nenhuma pergunta ativa — de qualquer
//      conta. Quiz assim não abre sala; no catálogo ele só
//      ocupa espaço com um botão morto.
//   2. Cria os quizzes do catálogo, cada um com 10 perguntas (o
//      mínimo exigido). Os AUTORES variam: a maioria é de contas
//      de jogadores de demonstração e alguns ficam na conta demo
//      — num site de verdade o catálogo é feito por muita gente,
//      e com um autor só o perfil público e o "Criado por" não
//      teriam o que mostrar.
//   3. Inventa um histórico de aberturas (tabela ACESSOS, mais
//      abaixo): uns quizzes são os mais acessados de sempre, e
//      OUTROS estão em alta nesta semana e hoje — assim as
//      fileiras "mais acessados" e "da semana" não se repetem.
//   4. Inventa partidas jogadas (com apelidos e pontos) e as
//      notas que esses jogadores deram: uma parte hoje, uma parte
//      nesta semana e o resto mais antigo, para o ranking de
//      hoje, o da semana e o geral terem o que mostrar. Os
//      jogadores ganham contas (jogador1@quiz.dev...), porque o
//      ranking só conta quem joga com conta.
//   5. Aplica as capas ilustradas de db/capas/.
//   6. O que mostra as telas mais novas: dois autores que publicam
//      como anônimos, um quiz cuja conta foi apagada (autor
//      desconhecido), a fila de moderação com um exemplo de cada aba
//      e as notificações desses autores.
//
// Os passos 3 e 4 são dado FALSO, e estão aqui só para
// demonstração: essas seções existem para medir uso real, e num
// banco novo elas nascem vazias de propósito. Nunca rode isto num
// banco com gente de verdade usando — os rankings passariam a
// mentir.
//
// O CATÁLOGO NÃO É DE UMA CONTA
// O que põe um quiz no catálogo é a situação 'publicado', não o
// dono: a página inicial lista todo quiz publicado, de qualquer
// autor (GET /api/quizzes). O autor é só o crédito. Esta lista
// aqui é o catálogo INICIAL; os próximos entram pela moderação.
//
// Pode rodar várias vezes: antes de criar, apaga os quizzes das
// contas de demonstração que tenham os mesmos títulos.
// ============================================================

import "dotenv/config";

import { pool } from "../db/pool.js";
import { aplicarCapasDoCatalogo } from "../db/capas/aplicar.js";
import { gerarHash } from "../src/servicos/senha.js";
import { pontosDoAcerto } from "../src/tempo-real/pontuacao.js";

const EMAIL = "demo@quiz.dev";
const SENHA = "demo12345";

// Cada pergunta: [enunciado, [CORRETA, errada, errada, errada]].
// A correta vem sempre primeiro aqui, porque é mais fácil de
// revisar assim; o script embaralha a posição na hora de gravar.
const CATALOGO = [
  // ---------------- geral ----------------
  {
    titulo: "Capitais do mundo", categoria: "geografia",
    etiquetas: ["países", "capitais", "mapa"],
    descricao: "Da Oceania às Américas: você sabe onde fica o governo?",
    perguntas: [
      ["Qual é a capital da Austrália?", ["Camberra", "Sydney", "Melbourne", "Perth"]],
      ["Qual é a capital do Canadá?", ["Ottawa", "Toronto", "Vancouver", "Montreal"]],
      ["Qual é a capital da Turquia?", ["Ancara", "Istambul", "Izmir", "Antália"]],
      ["Qual é a capital do Japão?", ["Tóquio", "Osaka", "Quioto", "Hiroshima"]],
      ["Qual é a capital da Argentina?", ["Buenos Aires", "Córdoba", "Rosário", "Mendoza"]],
      ["Qual é a capital do Egito?", ["Cairo", "Alexandria", "Luxor", "Gizé"]],
      ["Qual é a capital da Coreia do Sul?", ["Seul", "Busan", "Incheon", "Pyongyang"]],
      ["Qual é a capital da Nova Zelândia?", ["Wellington", "Auckland", "Christchurch", "Queenstown"]],
      ["Qual é a capital da Suíça?", ["Berna", "Zurique", "Genebra", "Basileia"]],
      ["Qual é a capital do Marrocos?", ["Rabat", "Casablanca", "Marrakech", "Fez"]]
    ]
  },
  {
    titulo: "Culinária brasileira", categoria: "culinaria",
    etiquetas: ["comida", "brasil", "receitas"],
    descricao: "Pratos típicos de norte a sul do país.",
    perguntas: [
      ["Qual prato leva feijão-preto e carnes de porco?", ["Feijoada", "Moqueca", "Baião de dois", "Vatapá"]],
      ["O acarajé é típico de qual estado?", ["Bahia", "Pará", "Pernambuco", "Maranhão"]],
      ["O pão de queijo é típico de qual estado?", ["Minas Gerais", "Goiás", "São Paulo", "Paraná"]],
      ["De que é feita a tapioca?", ["Goma de mandioca", "Farinha de trigo", "Fubá de milho", "Farinha de arroz"]],
      ["O tacacá é típico de qual região?", ["Norte", "Sul", "Sudeste", "Centro-Oeste"]],
      ["O churrasco gaúcho é tradição de qual estado?", ["Rio Grande do Sul", "Santa Catarina", "Paraná", "Mato Grosso do Sul"]],
      ["O açaí vem de que tipo de planta?", ["Palmeira", "Cacto", "Arbusto rasteiro", "Trepadeira"]],
      ["Que bebida é destilada a partir da cana-de-açúcar?", ["Cachaça", "Tiquira", "Licor de jenipapo", "Quentão"]],
      ["Além do chocolate, qual é o ingrediente principal do brigadeiro?", ["Leite condensado", "Creme de leite", "Leite em pó", "Doce de leite"]],
      ["Que prato baiano leva peixe, dendê e leite de coco?", ["Moqueca baiana", "Feijão tropeiro", "Arroz carreteiro", "Barreado"]]
    ]
  },
  {
    titulo: "Reino animal", categoria: "natureza",
    etiquetas: ["animais", "biologia", "curiosidades"],
    descricao: "Recordes e curiosidades da natureza.",
    perguntas: [
      ["Qual é o maior mamífero do planeta?", ["Baleia-azul", "Elefante-africano", "Cachalote", "Girafa"]],
      ["Qual é o animal terrestre mais rápido?", ["Guepardo", "Leão", "Antílope", "Cavalo"]],
      ["Quantas patas tem uma aranha?", ["8", "6", "10", "12"]],
      ["Qual destes mamíferos consegue voar?", ["Morcego", "Esquilo-voador", "Pinguim", "Avestruz"]],
      ["Qual é a maior ave do mundo?", ["Avestruz", "Condor", "Ema", "Albatroz"]],
      ["Quantos corações tem um polvo?", ["3", "1", "2", "8"]],
      ["Qual destes animais é um marsupial?", ["Canguru", "Preguiça", "Tatu", "Capivara"]],
      ["Qual é o maior roedor do mundo?", ["Capivara", "Castor", "Paca", "Porco-espinho"]],
      ["Como se chama o filhote do cavalo?", ["Potro", "Bezerro", "Leitão", "Cordeiro"]],
      ["Qual destes é um anfíbio?", ["Sapo", "Jacaré", "Tartaruga", "Lagarto"]]
    ]
  },

  // ---------------- anime ----------------
  {
    titulo: "Naruto", categoria: "anime",
    etiquetas: ["anime", "mangá", "ninja"],
    descricao: "O ninja cabeça-dura da Vila da Folha.",
    perguntas: [
      ["Qual é o sobrenome de Naruto?", ["Uzumaki", "Uchiha", "Hatake", "Hyuga"]],
      ["Que criatura está selada dentro de Naruto?", ["A Raposa de Nove Caudas", "O Tanuki de Uma Cauda", "O Polvo de Oito Caudas", "O Gato de Duas Caudas"]],
      ["Quem é o líder do Time 7?", ["Kakashi Hatake", "Jiraiya", "Iruka Umino", "Might Guy"]],
      ["Em que vila Naruto nasceu?", ["Vila Oculta da Folha", "Vila Oculta da Areia", "Vila Oculta da Névoa", "Vila Oculta da Nuvem"]],
      ["Qual é o grande sonho de Naruto?", ["Tornar-se Hokage", "Vingar o próprio clã", "Ser o ninja mais rico", "Sair da vila"]],
      ["Que técnica de Naruto é uma esfera de chakra na palma da mão?", ["Rasengan", "Chidori", "Amaterasu", "Kamui"]],
      ["A que clã pertence Sasuke?", ["Uchiha", "Hyuga", "Nara", "Akimichi"]],
      ["Quem é a ninja médica do Time 7?", ["Sakura Haruno", "Hinata Hyuga", "Ino Yamanaka", "Tenten"]],
      ["Quem ensina o Rasengan a Naruto?", ["Jiraiya", "Kakashi Hatake", "Iruka Umino", "Hiruzen Sarutobi"]],
      ["Como se chama a organização de capas com nuvens vermelhas?", ["Akatsuki", "Anbu", "Raiz", "Otogakure"]]
    ]
  },
  {
    titulo: "One Piece", categoria: "anime",
    etiquetas: ["anime", "mangá", "piratas"],
    descricao: "A tripulação do Chapéu de Palha atrás do grande tesouro.",
    perguntas: [
      ["Qual é o sonho de Luffy?", ["Tornar-se o Rei dos Piratas", "Ser almirante da Marinha", "Achar o All Blue", "Desenhar o mapa do mundo"]],
      ["Qual Akuma no Mi Luffy comeu?", ["Gomu Gomu no Mi", "Mera Mera no Mi", "Bara Bara no Mi", "Hito Hito no Mi"]],
      ["Quem é o espadachim do bando?", ["Roronoa Zoro", "Sanji", "Usopp", "Brook"]],
      ["Qual foi o primeiro navio do bando?", ["Going Merry", "Thousand Sunny", "Red Force", "Moby Dick"]],
      ["Quem é o cozinheiro do bando?", ["Sanji", "Zoro", "Usopp", "Franky"]],
      ["Quem é a navegadora do bando?", ["Nami", "Nico Robin", "Vivi", "Boa Hancock"]],
      ["Qual é o segundo navio do bando?", ["Thousand Sunny", "Going Merry", "Oro Jackson", "Red Force"]],
      ["Quem é o médico do bando, uma rena?", ["Tony Tony Chopper", "Brook", "Franky", "Jinbe"]],
      ["Que pirata deu o chapéu de palha a Luffy?", ["Shanks", "Barba Branca", "Gol D. Roger", "Portgas D. Ace"]],
      ["Qual é o nome completo de Luffy?", ["Monkey D. Luffy", "Portgas D. Luffy", "Gol D. Luffy", "Roronoa Luffy"]]
    ]
  },
  {
    titulo: "Dragon Ball", categoria: "anime",
    etiquetas: ["anime", "mangá", "luta"],
    descricao: "Saiyajins, esferas do dragão e muito ki.",
    perguntas: [
      ["De que planeta Goku é originário?", ["Vegeta", "Namekusei", "Terra", "Yardrat"]],
      ["Quantas esferas é preciso reunir para chamar o dragão?", ["7", "5", "9", "12"]],
      ["Como se chama o dragão das esferas da Terra?", ["Shenlong", "Porunga", "Kaioh", "Bills"]],
      ["Contra quem Goku vira Super Saiyajin pela primeira vez?", ["Freeza", "Cell", "Majin Boo", "Vegeta"]],
      ["Qual é o nome saiyajin de Goku?", ["Kakarotto", "Raditz", "Bardock", "Broly"]],
      ["Quem é o melhor amigo de infância de Goku?", ["Kuririn", "Yamcha", "Tenshinhan", "Chaozu"]],
      ["Quem é o primeiro grande mestre de artes marciais de Goku?", ["Mestre Kame", "Senhor Kaioh", "Bills", "Piccolo"]],
      ["Como se chama o primeiro filho de Goku?", ["Gohan", "Goten", "Trunks", "Pan"]],
      ["Que golpe Goku lança com as mãos juntas?", ["Kamehameha", "Final Flash", "Makankosappo", "Kienzan"]],
      ["Em que Goku voa quando criança?", ["Na Nuvem Voadora", "Num dragão", "Numa cápsula-avião", "Teletransporte"]]
    ]
  },

  // ---------------- games ----------------
  {
    titulo: "Pokémon", categoria: "games",
    etiquetas: ["nintendo", "rpg", "monstrinhos"],
    descricao: "Temos que pegar! Mas quanto você sabe?",
    perguntas: [
      ["Qual é o primeiro Pokémon de Ash no anime?", ["Pikachu", "Charmander", "Bulbasaur", "Squirtle"]],
      ["Qual é o número 1 da Pokédex?", ["Bulbasaur", "Pikachu", "Mew", "Arceus"]],
      ["De que tipo é o Charmander?", ["Fogo", "Dragão", "Pedra", "Lutador"]],
      ["Que professor entrega o primeiro Pokémon em Kanto?", ["Professor Carvalho", "Professor Elm", "Professor Birch", "Professor Rowan"]],
      ["Como se chama a equipe de vilões que persegue Ash?", ["Equipe Rocket", "Equipe Magma", "Equipe Galáctica", "Equipe Aqua"]],
      ["Em que Pikachu evolui com a Pedra do Trovão?", ["Raichu", "Pichu", "Jolteon", "Electabuzz"]],
      ["Qual Pokémon foi criado em laboratório a partir do DNA de Mew?", ["Mewtwo", "Lugia", "Ditto", "Celebi"]],
      ["De que tipo é o Squirtle?", ["Água", "Gelo", "Planta", "Normal"]],
      ["Quantas insígnias são precisas para a Liga de Kanto?", ["8", "6", "10", "12"]],
      ["Qual é a evolução final do Charmander?", ["Charizard", "Charmeleon", "Dragonite", "Arcanine"]]
    ]
  },
  {
    titulo: "Minecraft", categoria: "games",
    etiquetas: ["games", "sobrevivência", "construção"],
    descricao: "Blocos, creepers e o End.",
    perguntas: [
      ["De que bloco é feito o portal do Nether?", ["Obsidiana", "Pedra", "Diamante", "Ferro"]],
      ["Qual criatura verde explode perto do jogador?", ["Creeper", "Zumbi", "Enderman", "Esqueleto"]],
      ["Qual chefe vive no End?", ["Dragão do Ender", "Wither", "Guardião Ancião", "Warden"]],
      ["Que empresa comprou o Minecraft em 2014?", ["Microsoft", "Sony", "Nintendo", "Electronic Arts"]],
      ["Qual é a picareta mais fraca que consegue minerar diamante?", ["Ferro", "Pedra", "Madeira", "Ouro"]],
      ["O que machuca o Enderman?", ["Água", "Luz do sol", "Neve", "Areia"]],
      ["Que item se usa para domar um lobo?", ["Osso", "Peixe cru", "Trigo", "Cenoura"]],
      ["Quantos blocos de obsidiana, no mínimo, formam um portal do Nether?", ["10", "14", "8", "12"]],
      ["Qual é o nome do personagem padrão masculino?", ["Steve", "Alex", "Herobrine", "Notch"]],
      ["Quem criou o Minecraft?", ["Markus \"Notch\" Persson", "Gabe Newell", "Hideo Kojima", "Shigeru Miyamoto"]]
    ]
  },
  {
    titulo: "Super Mario", categoria: "games",
    etiquetas: ["nintendo", "plataforma", "clássicos"],
    descricao: "O encanador mais famoso dos videogames.",
    perguntas: [
      ["Qual é a profissão do Mario?", ["Encanador", "Carpinteiro", "Eletricista", "Pedreiro"]],
      ["Como se chama o irmão do Mario?", ["Luigi", "Wario", "Toad", "Yoshi"]],
      ["Quem é o principal vilão da série?", ["Bowser", "Wario", "Donkey Kong", "Waluigi"]],
      ["Em que jogo o Mario apareceu pela primeira vez, em 1981?", ["Donkey Kong", "Super Mario Bros.", "Mario Kart", "Mario Bros."]],
      ["Que princesa Mario costuma salvar?", ["Peach", "Daisy", "Zelda", "Rosalina"]],
      ["Qual dinossauro verde é companheiro de Mario?", ["Yoshi", "Birdo", "Rex", "Koopa"]],
      ["Que item faz Mario crescer?", ["Super Cogumelo", "Flor de Fogo", "Super Estrela", "Pena"]],
      ["Em que reino se passam as aventuras de Mario?", ["Reino dos Cogumelos", "Hyrule", "Dream Land", "Mobius"]],
      ["Quem criou o Mario?", ["Shigeru Miyamoto", "Hideo Kojima", "Satoshi Tajiri", "Masahiro Sakurai"]],
      ["Qual rival de Mario usa roupa amarela?", ["Wario", "Waluigi", "Bowser Jr.", "Toad"]]
    ]
  },

  // ---------------- filmes ----------------
  {
    titulo: "Harry Potter", categoria: "filmes",
    etiquetas: ["fantasia", "magia", "livros"],
    descricao: "Hogwarts, feitiços e o menino que sobreviveu.",
    perguntas: [
      ["Em que casa de Hogwarts Harry fica?", ["Grifinória", "Sonserina", "Corvinal", "Lufa-Lufa"]],
      ["Como se chama a coruja de Harry?", ["Edwiges", "Errol", "Píchi", "Bicuço"]],
      ["Qual é o esporte jogado em vassouras?", ["Quadribol", "Críquete", "Bludgerbol", "Vassobol"]],
      ["Quem escreveu os livros da série?", ["J.K. Rowling", "Stephen King", "J.R.R. Tolkien", "Rick Riordan"]],
      ["Quem é o diretor de Hogwarts nos primeiros livros?", ["Alvo Dumbledore", "Severo Snape", "Minerva McGonagall", "Horácio Slughorn"]],
      ["Como se chama o grande vilão da série?", ["Lord Voldemort", "Draco Malfoy", "Lúcio Malfoy", "Belatriz Lestrange"]],
      ["Quem são os melhores amigos de Harry?", ["Rony e Hermione", "Draco e Neville", "Fred e Jorge", "Luna e Gina"]],
      ["De que plataforma parte o trem para Hogwarts?", ["9¾", "7½", "10¾", "9½"]],
      ["Que feitiço desarma o oponente?", ["Expelliarmus", "Lumos", "Alohomora", "Wingardium Leviosa"]],
      ["Que formato tem a cicatriz na testa de Harry?", ["Raio", "Estrela", "Lua crescente", "Cruz"]]
    ]
  },
  {
    titulo: "Star Wars", categoria: "filmes",
    etiquetas: ["sci-fi", "espaço", "saga"],
    descricao: "Há muito tempo, numa galáxia muito, muito distante...",
    perguntas: [
      ["Quem é o pai de Luke Skywalker?", ["Darth Vader", "Obi-Wan Kenobi", "Han Solo", "Imperador Palpatine"]],
      ["Qual é a arma típica de um Jedi?", ["Sabre de luz", "Blaster", "Arco energético", "Lança de plasma"]],
      ["Quem é o dono da Millennium Falcon no filme de 1977?", ["Han Solo", "Luke Skywalker", "Leia Organa", "Obi-Wan Kenobi"]],
      ["Em que ano estreou o primeiro filme da saga?", ["1977", "1980", "1983", "1999"]],
      ["Qual mestre Jedi é pequeno e verde?", ["Yoda", "Mace Windu", "Qui-Gon Jinn", "Plo Koon"]],
      ["Como se chama o droide dourado?", ["C-3PO", "R2-D2", "BB-8", "K-2SO"]],
      ["De que planeta é Luke Skywalker?", ["Tatooine", "Naboo", "Hoth", "Endor"]],
      ["Como se chama a estação do Império capaz de destruir planetas?", ["Estrela da Morte", "Base Starkiller", "Destróier Estelar", "Executor"]],
      ["Quem criou Star Wars?", ["George Lucas", "Steven Spielberg", "James Cameron", "J.J. Abrams"]],
      ["Quem é a irmã gêmea de Luke?", ["Leia", "Padmé", "Rey", "Mon Mothma"]]
    ]
  },
  {
    titulo: "Universo Marvel", categoria: "filmes",
    etiquetas: ["super-heróis", "quadrinhos", "saga"],
    descricao: "Vingadores, joias do infinito e muito mais.",
    perguntas: [
      ["Qual é a identidade do Homem de Ferro?", ["Tony Stark", "Steve Rogers", "Bruce Banner", "Peter Parker"]],
      ["Como se chama o martelo de Thor?", ["Mjölnir", "Gungnir", "Excalibur", "Rompe-Tormentas"]],
      ["Qual filme abriu o Universo Cinematográfico Marvel, em 2008?", ["Homem de Ferro", "O Incrível Hulk", "Capitão América", "Thor"]],
      ["De que país o Pantera Negra é rei?", ["Wakanda", "Latvéria", "Sokovia", "Genosha"]],
      ["Qual é a identidade do Capitão América?", ["Steve Rogers", "Bucky Barnes", "Sam Wilson", "Clint Barton"]],
      ["Que vilão estala os dedos com a Manopla do Infinito?", ["Thanos", "Loki", "Ultron", "Hela"]],
      ["Quantas Joias do Infinito existem?", ["6", "5", "7", "4"]],
      ["Quem é o irmão adotivo de Thor?", ["Loki", "Heimdall", "Odin", "Balder"]],
      ["Que herói se transforma quando fica com raiva?", ["Hulk", "Visão", "Homem-Formiga", "Doutor Estranho"]],
      ["De que metal é o escudo do Capitão América?", ["Vibranium", "Adamantium", "Uru", "Aço"]]
    ]
  },

  // ---------------- musica ----------------
  {
    titulo: "The Beatles", categoria: "musica",
    etiquetas: ["rock", "banda", "anos 60"],
    descricao: "Os quatro garotos de Liverpool.",
    perguntas: [
      ["De que cidade são os Beatles?", ["Liverpool", "Londres", "Manchester", "Dublin"]],
      ["Quem destes NÃO fez parte dos Beatles?", ["Mick Jagger", "Ringo Starr", "George Harrison", "Paul McCartney"]],
      ["Que álbum tem a banda atravessando a faixa de pedestres na capa?", ["Abbey Road", "Revolver", "Let It Be", "Help!"]],
      ["Quem era o baterista da banda?", ["Ringo Starr", "John Lennon", "George Harrison", "Paul McCartney"]],
      ["Qual dupla assinava a maior parte das músicas?", ["Lennon e McCartney", "Harrison e Starr", "Lennon e Harrison", "McCartney e Starr"]],
      ["Em que ano a banda acabou?", ["1970", "1965", "1975", "1980"]],
      ["De que cor é o submarino da música famosa da banda?", ["Amarelo", "Azul", "Vermelho", "Verde"]],
      ["Em que programa de TV americano a banda se apresentou em 1964?", ["The Ed Sullivan Show", "The Tonight Show", "Saturday Night Live", "American Bandstand"]],
      ["Que Beatle foi assassinado em 1980?", ["John Lennon", "George Harrison", "Paul McCartney", "Ringo Starr"]],
      ["Qual destes é um álbum dos Beatles?", ["Sgt. Pepper's Lonely Hearts Club Band", "Thriller", "The Dark Side of the Moon", "Led Zeppelin IV"]]
    ]
  },
  {
    titulo: "MPB", categoria: "musica",
    etiquetas: ["mpb", "música brasileira", "cantores"],
    descricao: "Bossa nova, Tropicália e os grandes da música brasileira.",
    perguntas: [
      ["Quem compôs \"Garota de Ipanema\"?", ["Tom Jobim e Vinicius de Moraes", "Caetano Veloso e Gilberto Gil", "Chico Buarque e Toquinho", "João Gilberto e Carlos Lyra"]],
      ["Que movimento Caetano e Gil lideraram no fim dos anos 1960?", ["Tropicália", "Bossa Nova", "Jovem Guarda", "Clube da Esquina"]],
      ["Que cantora ganhou o apelido de \"Pimentinha\"?", ["Elis Regina", "Gal Costa", "Maria Bethânia", "Nara Leão"]],
      ["Quem gravou o álbum \"Construção\", de 1971?", ["Chico Buarque", "Milton Nascimento", "Caetano Veloso", "Jorge Ben"]],
      ["Quem ficou conhecido como o Rei da Jovem Guarda?", ["Roberto Carlos", "Erasmo Carlos", "Ronnie Von", "Wanderley Cardoso"]],
      ["Que cantor fez a gravação de \"Chega de Saudade\" considerada o marco da bossa nova?", ["João Gilberto", "Tom Jobim", "Vinicius de Moraes", "Caetano Veloso"]],
      ["Milton Nascimento é ligado a qual movimento mineiro?", ["Clube da Esquina", "Tropicália", "Jovem Guarda", "Manguebeat"]],
      ["Quem compôs \"Aquarela do Brasil\"?", ["Ary Barroso", "Noel Rosa", "Pixinguinha", "Cartola"]],
      ["Gilberto Gil foi ministro de qual pasta?", ["Cultura", "Educação", "Turismo", "Meio Ambiente"]],
      ["Quem compôs \"Carinhoso\"?", ["Pixinguinha", "Cartola", "Noel Rosa", "Ary Barroso"]]
    ]
  },
  {
    titulo: "Rock nacional", categoria: "musica",
    etiquetas: ["rock", "banda", "brasil"],
    descricao: "As bandas que marcaram os anos 80.",
    perguntas: [
      ["Quem era o vocalista da Legião Urbana?", ["Renato Russo", "Cazuza", "Herbert Vianna", "Dinho Ouro Preto"]],
      ["De que banda Cazuza foi vocalista?", ["Barão Vermelho", "Titãs", "Paralamas do Sucesso", "Capital Inicial"]],
      ["Quem é o vocalista dos Paralamas do Sucesso?", ["Herbert Vianna", "Nando Reis", "Frejat", "Lobão"]],
      ["Que festival teve a primeira edição no Rio, em 1985?", ["Rock in Rio", "Lollapalooza", "Hollywood Rock", "Monsters of Rock"]],
      ["De que cidade é a Legião Urbana?", ["Brasília", "Rio de Janeiro", "São Paulo", "Porto Alegre"]],
      ["Que banda gravou \"Sonífera Ilha\", em 1984?", ["Titãs", "Ultraje a Rigor", "Ira!", "Kid Abelha"]],
      ["De que banda Rogério Flausino é vocalista?", ["Jota Quest", "Skank", "Capital Inicial", "Charlie Brown Jr."]],
      ["Rita Lee começou a carreira em qual banda?", ["Os Mutantes", "Secos & Molhados", "Novos Baianos", "Blitz"]],
      ["De que banda Dinho Ouro Preto é vocalista?", ["Capital Inicial", "Legião Urbana", "Barão Vermelho", "Titãs"]],
      ["Que banda de Belo Horizonte tem Samuel Rosa na voz?", ["Skank", "Jota Quest", "Pato Fu", "Sepultura"]]
    ]
  },

  // ---------------- esportes ----------------
  {
    titulo: "Copa do Mundo", categoria: "esportes",
    etiquetas: ["futebol", "seleções", "torneio"],
    descricao: "A história do maior torneio do futebol.",
    perguntas: [
      ["Quantas Copas do Mundo o Brasil já ganhou?", ["5", "4", "6", "3"]],
      ["Quem venceu a Copa de 2022, no Catar?", ["Argentina", "França", "Croácia", "Brasil"]],
      ["Quem é o maior artilheiro da história das Copas?", ["Miroslav Klose", "Ronaldo", "Pelé", "Lionel Messi"]],
      ["Que país sediou a Copa de 2014?", ["Brasil", "Alemanha", "África do Sul", "Rússia"]],
      ["Em que ano o Brasil ganhou a primeira Copa?", ["1958", "1950", "1962", "1970"]],
      ["Que país sediou a primeira Copa, em 1930?", ["Uruguai", "Brasil", "Itália", "Argentina"]],
      ["Quem venceu a Copa de 2018?", ["França", "Croácia", "Bélgica", "Alemanha"]],
      ["Quem marcou os dois gols do Brasil na final de 2002?", ["Ronaldo", "Rivaldo", "Ronaldinho", "Roberto Carlos"]],
      ["Que país sediou a Copa de 2010?", ["África do Sul", "Alemanha", "Japão", "Brasil"]],
      ["Qual foi o placar de Alemanha x Brasil na semifinal de 2014?", ["7 a 1", "3 a 0", "5 a 2", "4 a 1"]]
    ]
  },
  {
    titulo: "Fórmula 1", categoria: "esportes",
    etiquetas: ["corrida", "automobilismo", "carros"],
    descricao: "Velocidade, pit stops e lendas das pistas.",
    perguntas: [
      ["Que brasileiro foi campeão mundial em 1988, 1990 e 1991?", ["Ayrton Senna", "Nelson Piquet", "Emerson Fittipaldi", "Rubens Barrichello"]],
      ["Em que autódromo de São Paulo é disputado o GP do Brasil?", ["Interlagos", "Monza", "Silverstone", "Suzuka"]],
      ["Que bandeira indica o fim da corrida?", ["Quadriculada", "Vermelha", "Amarela", "Azul"]],
      ["Quantos títulos mundiais Michael Schumacher conquistou?", ["7", "5", "6", "4"]],
      ["Que equipe tem o cavalo empinado como símbolo?", ["Ferrari", "McLaren", "Williams", "Mercedes"]],
      ["Qual piloto divide com Schumacher o recorde de 7 títulos?", ["Lewis Hamilton", "Sebastian Vettel", "Ayrton Senna", "Alain Prost"]],
      ["Quem foi o primeiro brasileiro campeão da Fórmula 1?", ["Emerson Fittipaldi", "Nelson Piquet", "Ayrton Senna", "Felipe Massa"]],
      ["Que GP é disputado nas ruas de Monte Carlo?", ["GP de Mônaco", "GP da França", "GP da Itália", "GP da Espanha"]],
      ["O que indica a bandeira amarela?", ["Perigo: proibido ultrapassar", "Fim da corrida", "Pista liberada", "Volta mais rápida"]],
      ["Quantos títulos mundiais Nelson Piquet conquistou?", ["3", "2", "4", "1"]]
    ]
  },
  {
    titulo: "NBA", categoria: "esportes",
    etiquetas: ["basquete", "liga", "estados unidos"],
    descricao: "O basquete da liga americana.",
    perguntas: [
      ["Em que time Michael Jordan conquistou seus seis títulos?", ["Chicago Bulls", "Los Angeles Lakers", "Boston Celtics", "Washington Wizards"]],
      ["Quantos pontos vale uma cesta feita de fora do arco?", ["3", "2", "4", "1"]],
      ["Kobe Bryant jogou a carreira inteira em qual time?", ["Los Angeles Lakers", "Chicago Bulls", "Miami Heat", "New York Knicks"]],
      ["Quantos jogadores de cada time ficam em quadra?", ["5", "6", "7", "4"]],
      ["Que jogador é chamado de \"King James\"?", ["LeBron James", "James Harden", "Michael Jordan", "Kevin Durant"]],
      ["Qual é a altura oficial do aro?", ["3,05 m", "2,85 m", "3,25 m", "3,50 m"]],
      ["Em quantos quartos se divide uma partida da NBA?", ["4", "2", "3", "5"]],
      ["Que brasileiro foi campeão da NBA pelo San Antonio Spurs em 2014?", ["Tiago Splitter", "Nenê", "Leandrinho", "Anderson Varejão"]],
      ["Stephen Curry é ídolo de qual time?", ["Golden State Warriors", "Los Angeles Lakers", "Boston Celtics", "Miami Heat"]],
      ["Quantos segundos o ataque tem para arremessar?", ["24", "30", "20", "35"]]
    ]
  },

  // ---------------- historia ----------------
  {
    titulo: "Brasil Império", categoria: "historia",
    etiquetas: ["brasil", "monarquia", "século 19"],
    descricao: "Da Independência à República.",
    perguntas: [
      ["Em que ano o Brasil declarou a independência?", ["1822", "1808", "1889", "1831"]],
      ["Quem foi o primeiro imperador do Brasil?", ["Dom Pedro I", "Dom Pedro II", "Dom João VI", "Deodoro da Fonseca"]],
      ["Que lei aboliu a escravidão no Brasil?", ["Lei Áurea", "Lei do Ventre Livre", "Lei dos Sexagenários", "Lei Eusébio de Queirós"]],
      ["Em que ano foi proclamada a República?", ["1889", "1888", "1891", "1822"]],
      ["Quem foi o último imperador do Brasil?", ["Dom Pedro II", "Dom Pedro I", "Dom João VI", "Dom Miguel"]],
      ["Em que ano a família real portuguesa chegou ao Brasil?", ["1808", "1822", "1789", "1815"]],
      ["Que princesa assinou a Lei Áurea?", ["Isabel", "Leopoldina", "Carlota Joaquina", "Maria I"]],
      ["Quem proclamou a República?", ["Deodoro da Fonseca", "Floriano Peixoto", "Benjamin Constant", "Rui Barbosa"]],
      ["Contra que país o Brasil lutou de 1864 a 1870, ao lado de Argentina e Uruguai?", ["Paraguai", "Bolívia", "Chile", "Peru"]],
      ["Às margens de que riacho Dom Pedro proclamou a independência?", ["Ipiranga", "Tietê", "Anhangabaú", "Pinheiros"]]
    ]
  },
  {
    titulo: "Segunda Guerra Mundial", categoria: "historia",
    etiquetas: ["guerra", "século 20", "europa"],
    descricao: "O conflito que mudou o século XX.",
    perguntas: [
      ["Em que ano começou a Segunda Guerra?", ["1939", "1914", "1941", "1945"]],
      ["Que ataque levou os Estados Unidos a entrar na guerra?", ["Pearl Harbor", "Dunquerque", "Stalingrado", "Midway"]],
      ["Como ficou conhecido o desembarque aliado na Normandia, em 6 de junho de 1944?", ["Dia D", "Blitzkrieg", "Operação Barbarossa", "Dia V"]],
      ["Que tropa o Brasil enviou para lutar na Itália?", ["Força Expedicionária Brasileira", "Legião Brasileira", "Guarda Nacional", "Brigada Tiradentes"]],
      ["Em que ano a Segunda Guerra terminou?", ["1945", "1944", "1946", "1939"]],
      ["Que país a Alemanha invadiu em 1º de setembro de 1939?", ["Polônia", "França", "Bélgica", "Áustria"]],
      ["Que cidades japonesas foram atingidas por bombas atômicas?", ["Hiroshima e Nagasaki", "Tóquio e Osaka", "Kyoto e Kobe", "Nagoya e Sapporo"]],
      ["Quem foi o primeiro-ministro britânico durante a maior parte da guerra?", ["Winston Churchill", "Neville Chamberlain", "Clement Attlee", "Anthony Eden"]],
      ["Como se chamava a aliança de Alemanha, Itália e Japão?", ["Eixo", "Aliados", "Tríplice Entente", "Pacto de Varsóvia"]],
      ["Em que batalha a União Soviética derrotou o exército alemão em 1943?", ["Stalingrado", "Normandia", "Midway", "Ardenas"]]
    ]
  },
  {
    titulo: "Egito Antigo", categoria: "historia",
    etiquetas: ["antiguidade", "faraós", "civilizações"],
    descricao: "Faraós, pirâmides e hieróglifos.",
    perguntas: [
      ["Que rio sustentou a civilização egípcia?", ["Nilo", "Tigre", "Eufrates", "Jordão"]],
      ["Como se chama a escrita do Egito Antigo?", ["Hieróglifos", "Cuneiforme", "Runas", "Ideogramas"]],
      ["Qual é a maior pirâmide de Gizé?", ["Quéops", "Quéfren", "Miquerinos", "Djoser"]],
      ["Que pedra permitiu decifrar os hieróglifos?", ["Pedra de Roseta", "Pedra Filosofal", "Pedra de Gizé", "Pedra de Tebas"]],
      ["Como eram chamados os reis do Egito Antigo?", ["Faraós", "Césares", "Czares", "Sultões"]],
      ["Que faraó teve a tumba encontrada quase intacta em 1922?", ["Tutancâmon", "Ramsés II", "Quéops", "Akhenaton"]],
      ["Que estátua com corpo de leão e cabeça humana fica em Gizé?", ["Esfinge", "Colosso", "Obelisco", "Quimera"]],
      ["Que rainha egípcia se relacionou com Júlio César e Marco Antônio?", ["Cleópatra", "Nefertiti", "Hatshepsut", "Nefertari"]],
      ["Como se chama o processo de preservar os corpos?", ["Mumificação", "Cremação", "Fossilização", "Embalsamamento a frio"]],
      ["Em que continente fica o Egito?", ["África", "Ásia", "Europa", "Oceania"]]
    ]
  },

  // ---------------- ciencia ----------------
  {
    titulo: "Sistema Solar", categoria: "ciencia",
    etiquetas: ["espaço", "astronomia", "planetas"],
    descricao: "Planetas, órbitas e o nosso cantinho do universo.",
    perguntas: [
      ["Qual é o maior planeta do Sistema Solar?", ["Júpiter", "Saturno", "Netuno", "Terra"]],
      ["Qual planeta é conhecido como planeta vermelho?", ["Marte", "Vênus", "Mercúrio", "Júpiter"]],
      ["Qual planeta fica mais perto do Sol?", ["Mercúrio", "Vênus", "Marte", "Terra"]],
      ["Quantos planetas tem o Sistema Solar?", ["8", "9", "7", "10"]],
      ["Qual planeta tem os anéis mais visíveis?", ["Saturno", "Júpiter", "Urano", "Netuno"]],
      ["Qual é o planeta mais quente?", ["Vênus", "Mercúrio", "Marte", "Júpiter"]],
      ["Quanto tempo, aproximadamente, a luz do Sol leva para chegar à Terra?", ["8 minutos", "8 segundos", "1 hora", "1 dia"]],
      ["Como Plutão é classificado hoje?", ["Planeta anão", "Planeta", "Cometa", "Satélite"]],
      ["Qual planeta gira com o eixo quase deitado?", ["Urano", "Netuno", "Saturno", "Marte"]],
      ["Qual é o planeta mais distante do Sol?", ["Netuno", "Urano", "Saturno", "Plutão"]]
    ]
  },
  {
    titulo: "Corpo humano", categoria: "ciencia",
    etiquetas: ["biologia", "anatomia", "saúde"],
    descricao: "Ossos, órgãos e células.",
    perguntas: [
      ["Qual é o maior órgão do corpo humano?", ["Pele", "Fígado", "Pulmão", "Intestino"]],
      ["Quantos ossos tem o corpo de um adulto?", ["206", "180", "250", "300"]],
      ["Que célula do sangue transporta oxigênio?", ["Hemácia", "Leucócito", "Plaqueta", "Neurônio"]],
      ["Qual é o osso mais longo do corpo?", ["Fêmur", "Tíbia", "Úmero", "Rádio"]],
      ["Quantos dentes tem um adulto, contando os sisos?", ["32", "28", "30", "36"]],
      ["Que órgão produz a insulina?", ["Pâncreas", "Fígado", "Estômago", "Baço"]],
      ["Onde fica o menor osso do corpo?", ["Ouvido", "Mão", "Pé", "Nariz"]],
      ["Que tipo sanguíneo é o doador universal?", ["O−", "AB+", "A+", "B−"]],
      ["Quantas cavidades tem o coração humano?", ["4", "2", "3", "6"]],
      ["Que órgão filtra o sangue e produz a urina?", ["Rim", "Fígado", "Bexiga", "Pâncreas"]]
    ]
  },
  {
    titulo: "Química básica", categoria: "ciencia",
    etiquetas: ["química", "elementos", "escola"],
    descricao: "Elementos, símbolos e a tabela periódica.",
    perguntas: [
      ["Qual é o símbolo químico do ouro?", ["Au", "Ag", "Or", "Go"]],
      ["Que gás forma a maior parte do ar?", ["Nitrogênio", "Oxigênio", "Gás carbônico", "Argônio"]],
      ["Qual é o número atômico do hidrogênio?", ["1", "2", "0", "8"]],
      ["Quem organizou a primeira tabela periódica?", ["Dmitri Mendeleev", "Marie Curie", "Antoine Lavoisier", "Isaac Newton"]],
      ["Qual é a fórmula da água?", ["H₂O", "CO₂", "O₂", "H₂O₂"]],
      ["Qual é o símbolo químico do sódio?", ["Na", "So", "Sd", "S"]],
      ["Uma solução com pH 7 é:", ["Neutra", "Ácida", "Básica", "Salina"]],
      ["Qual é o elemento mais abundante do universo?", ["Hidrogênio", "Oxigênio", "Carbono", "Hélio"]],
      ["Qual é o símbolo químico do ferro?", ["Fe", "Fr", "F", "Ir"]],
      ["Que gás as plantas absorvem na fotossíntese?", ["Gás carbônico", "Oxigênio", "Nitrogênio", "Hidrogênio"]]
    ]
  },

  // ---------------- tecnologia ----------------
  {
    titulo: "JavaScript", categoria: "tecnologia",
    etiquetas: ["programação", "web", "linguagem"],
    descricao: "As pegadinhas da linguagem da web.",
    perguntas: [
      ["Quanto vale typeof null?", ["\"object\"", "\"null\"", "\"undefined\"", "\"number\""]],
      ["Que palavra declara uma variável que não pode ser reatribuída?", ["const", "let", "var", "static"]],
      ["Quanto dá 0.1 + 0.2 === 0.3?", ["false", "true", "undefined", "NaN"]],
      ["Que método adiciona um item ao fim de um array?", ["push", "pop", "shift", "unshift"]],
      ["Quanto dá \"2\" + 2?", ["\"22\"", "4", "NaN", "Erro"]],
      ["Que operador compara sem converter os tipos?", ["===", "==", "=", "!="]],
      ["Que função transforma um texto JSON em objeto?", ["JSON.parse", "JSON.stringify", "JSON.toObject", "Object.fromJSON"]],
      ["Quanto vale typeof NaN?", ["\"number\"", "\"NaN\"", "\"undefined\"", "\"object\""]],
      ["Que palavra espera uma Promise dentro de uma função async?", ["await", "yield", "then", "defer"]],
      ["Que método cria um array novo transformando cada item?", ["map", "forEach", "filter", "reduce"]]
    ]
  },
  {
    titulo: "Como a internet funciona", categoria: "tecnologia",
    etiquetas: ["internet", "redes", "web"],
    descricao: "HTTP, DNS e o que acontece quando você digita um endereço.",
    perguntas: [
      ["O que significa a sigla HTTP?", ["HyperText Transfer Protocol", "High Transfer Text Protocol", "HyperText Transmission Program", "Host Text Transfer Protocol"]],
      ["Que código HTTP significa \"não encontrado\"?", ["404", "500", "301", "200"]],
      ["Quem criou a World Wide Web?", ["Tim Berners-Lee", "Bill Gates", "Steve Jobs", "Linus Torvalds"]],
      ["Para que serve o DNS?", ["Traduzir nomes de domínio em endereços IP", "Criptografar a conexão", "Guardar cookies", "Comprimir páginas"]],
      ["Qual é a porta padrão do HTTPS?", ["443", "80", "21", "8080"]],
      ["O que o \"S\" de HTTPS indica?", ["Que a conexão é criptografada", "Que o site é rápido", "Que o site é do governo", "Que o servidor é simples"]],
      ["Que código HTTP indica erro interno do servidor?", ["500", "404", "403", "301"]],
      ["O que é um endereço IP?", ["O número que identifica um aparelho na rede", "A senha do wi-fi", "O nome de um site", "Um tipo de cabo"]],
      ["Que linguagem estrutura o conteúdo de uma página?", ["HTML", "CSS", "SQL", "Python"]],
      ["O que é um cookie?", ["Um pequeno dado que o site guarda no navegador", "Um vírus", "Um tipo de anúncio", "Uma cópia da página"]]
    ]
  },
  {
    titulo: "Git", categoria: "tecnologia",
    etiquetas: ["programação", "versionamento", "ferramentas"],
    descricao: "Commits, branches e push.",
    perguntas: [
      ["Que comando grava as mudanças preparadas no histórico?", ["git commit", "git save", "git add", "git store"]],
      ["Que comando envia os commits para o repositório remoto?", ["git push", "git pull", "git send", "git upload"]],
      ["Quem criou o Git?", ["Linus Torvalds", "Guido van Rossum", "Brendan Eich", "Dennis Ritchie"]],
      ["Que comando mostra o que mudou e ainda não foi gravado?", ["git status", "git log", "git show", "git branch"]],
      ["Que comando cria uma cópia local de um repositório remoto?", ["git clone", "git copy", "git fork", "git init"]],
      ["Que comando traz as mudanças do remoto e as integra?", ["git pull", "git push", "git fetch --all", "git sync"]],
      ["Que comando prepara arquivos para o próximo commit?", ["git add", "git commit", "git stage-all", "git prepare"]],
      ["Que comando cria um branch novo e já muda para ele?", ["git switch -c", "git branch -m", "git merge", "git stash"]],
      ["Que comando mostra o histórico de commits?", ["git log", "git status", "git diff", "git history"]],
      ["Que comando guarda mudanças temporariamente sem fazer commit?", ["git stash", "git save", "git hold", "git reset"]]
    ]
  },

  // ---------------- educacao ----------------
  {
    titulo: "Gramática portuguesa", categoria: "educacao",
    etiquetas: ["português", "gramática", "escola"],
    descricao: "Plural, crase e ortografia.",
    perguntas: [
      ["Qual é o plural de \"cidadão\"?", ["Cidadãos", "Cidadões", "Cidadães", "Cidadãoes"]],
      ["Em qual frase a crase está correta?", ["Vou à escola", "Vou à pé", "Comecei à estudar", "Falei à ele"]],
      ["A que classe pertence a palavra \"rapidamente\"?", ["Advérbio", "Adjetivo", "Substantivo", "Verbo"]],
      ["Qual é a grafia correta?", ["Exceção", "Excessão", "Esceção", "Execeção"]],
      ["Qual é o plural de \"pão\"?", ["Pães", "Pãos", "Pões", "Pãoes"]],
      ["Qual é o antônimo de \"generoso\"?", ["Avarento", "Bondoso", "Gentil", "Caridoso"]],
      ["Em \"Os alunos estudaram muito\", qual é o sujeito?", ["Os alunos", "Estudaram", "Muito", "Não há sujeito"]],
      ["Qual palavra está acentuada corretamente?", ["Café", "Juíz", "Ítem", "Rúim"]],
      ["Qual é o coletivo de lobos?", ["Alcateia", "Cardume", "Manada", "Enxame"]],
      ["Complete: \"Quero ___ café.\"", ["mais", "mas", "más", "maz"]]
    ]
  },
  {
    titulo: "Matemática básica", categoria: "educacao",
    etiquetas: ["matemática", "contas", "escola"],
    descricao: "Contas rápidas para aquecer o cérebro.",
    perguntas: [
      ["Quanto é 7 × 8?", ["56", "54", "63", "48"]],
      ["Qual é a raiz quadrada de 144?", ["12", "14", "11", "16"]],
      ["Quanto somam os ângulos internos de um triângulo?", ["180°", "360°", "90°", "270°"]],
      ["Quanto é 25% de 200?", ["50", "25", "40", "75"]],
      ["Quanto é 15 × 4?", ["60", "45", "64", "54"]],
      ["Quanto é 2³?", ["8", "6", "9", "16"]],
      ["Qual é o primeiro número primo depois de 7?", ["11", "9", "13", "10"]],
      ["Quanto é 1/2 + 1/4?", ["3/4", "2/6", "1/6", "2/4"]],
      ["Quantos lados tem um hexágono?", ["6", "5", "7", "8"]],
      ["Quanto é 100 ÷ 8?", ["12,5", "12", "13,5", "11,5"]]
    ]
  },
  {
    titulo: "Geografia do Brasil", categoria: "geografia",
    etiquetas: ["brasil", "estados", "mapa"],
    descricao: "Estados, capitais e biomas.",
    perguntas: [
      ["Qual é o maior estado do Brasil em área?", ["Amazonas", "Pará", "Mato Grosso", "Minas Gerais"]],
      ["Quantos estados tem o Brasil, sem contar o Distrito Federal?", ["26", "27", "25", "24"]],
      ["Qual é a capital da Bahia?", ["Salvador", "Feira de Santana", "Ilhéus", "Porto Seguro"]],
      ["Qual é o maior bioma brasileiro?", ["Amazônia", "Cerrado", "Mata Atlântica", "Caatinga"]],
      ["Qual é a capital do Amazonas?", ["Manaus", "Belém", "Porto Velho", "Boa Vista"]],
      ["Qual é o maior rio totalmente brasileiro?", ["São Francisco", "Amazonas", "Paraná", "Tocantins"]],
      ["Qual é o ponto mais alto do Brasil?", ["Pico da Neblina", "Pico da Bandeira", "Monte Roraima", "Pedra da Mina"]],
      ["Quantas regiões oficiais o Brasil tem?", ["5", "4", "6", "7"]],
      ["Qual estado tem a maior população?", ["São Paulo", "Minas Gerais", "Rio de Janeiro", "Bahia"]],
      ["Qual é a capital de Santa Catarina?", ["Florianópolis", "Joinville", "Blumenau", "Chapecó"]]
    ]
  }
];

// ---------- Acessos de demonstração ----------
//
// [antigos, nesta semana (antes de hoje), hoje] por título.
//
// Os de cima são os "mais acessados de todos os tempos": muito
// acesso antigo e nenhum recente — e são os que têm capa
// ilustrada, porque é a fileira do topo da página. Os de baixo
// estão em alta AGORA, com pouco histórico. São grupos diferentes
// de propósito: com os mesmos quizzes nas duas listas, "da semana"
// só repetiria "de todos os tempos".
//
// Quem não está na tabela ganha uns poucos acessos antigos.
const ACESSOS = {
  "Segunda Guerra Mundial":   [144, 0, 0],
  "Fórmula 1":                [125, 2, 1],
  "Como a internet funciona": [114, 0, 0],
  "Sistema Solar":            [100, 0, 0],
  "Rock nacional":            [72, 0, 0],
  "Química básica":           [68, 0, 0],
  "Brasil Império":           [67, 0, 0],
  "Culinária brasileira":     [38, 0, 0],
  "Corpo humano":             [36, 0, 0],
  "Egito Antigo":             [24, 0, 0],
  "The Beatles":              [24, 0, 0],

  "Pokémon":           [6, 10, 4],
  "Copa do Mundo":     [5, 8, 4],
  "Minecraft":         [4, 8, 3],
  "One Piece":         [7, 8, 2],
  "Super Mario":       [5, 7, 2],
  "Reino animal":      [3, 6, 2],
  "Star Wars":         [9, 5, 2],
  "Capitais do mundo": [6, 5, 1],
  "Naruto":            [8, 4, 1],
  "Harry Potter":      [12, 3, 1]
};

// ---------- A fila de moderação, com um exemplo de cada aba ----------
//
// Casos que de fato chegam a um moderador (a IA recusa sozinha o
// que é claramente impróprio; o que sobra é dúvida e denúncia):
//
//   aguardando   a IA não confirmou um fato recente e pediu um humano;
//   tirados      três denúncias de "resposta desatualizada" tiraram do
//                ar um quiz de 2024 que estava certo na época: a IA
//                sugere datar o título, não mudar o gabarito;
//   contestações uma pergunta ambígua (Everest ou Mauna Kea?): a IA
//                recusou perguntando o que o autor quis dizer, e a
//                contestação é a resposta dele;
//   no ar        uma denúncia que procede, o quiz segue no catálogo.
//
// `npm run semear:fila` refaz só estes exemplos (e as notificações
// deles), sem mexer no resto do catálogo.
//
// A leitura da IA (triagem, sugestão, recado ao autor) vem escrita
// aqui, como se ela tivesse analisado: o semear roda sem IA.
const FILA_DEMO = [
  {
    autor: 15, // Lara
    titulo: "Copa do Mundo de 2026", categoria: "esportes",
    etiquetas: ["futebol", "copa", "curiosidades"],
    descricao: "A primeira Copa com 48 seleções, em três países.",
    situacao: "revisao", moderacao_por: "ia",
    moderacao_motivo: "A pergunta 3 aponta Carlo Ancelotti como técnico do Brasil na Copa de 2026; não consegui confirmar esse fato recente.",
    sugestao: "Conferir numa fonte atual quem é o técnico do Brasil na Copa de 2026 (pergunta 3). Se estiver certo, publicar; se não, recusar pedindo a correção.",
    recado: "Conferimos a pergunta 3, sobre o técnico do Brasil na Copa de 2026, e o seu quiz foi publicado. Obrigado!",
    suspeitas: [3],
    perguntas: [
      ["Quantas seleções disputam a Copa de 2026?", ["48", "32", "40", "64"]],
      ["Quais países sediam a Copa de 2026?", ["Estados Unidos, México e Canadá", "Estados Unidos e México", "Canadá e Estados Unidos", "Só os Estados Unidos"]],
      ["Quem é o técnico do Brasil na Copa de 2026?", ["Carlo Ancelotti", "Dorival Júnior", "Tite", "Fernando Diniz"]],
      ["Em que estádio foi o jogo de abertura?", ["Estádio Azteca", "MetLife Stadium", "SoFi Stadium", "BC Place"]],
      ["Qual país sediou a Copa pela terceira vez em 2026?", ["México", "Estados Unidos", "Canadá", "Nenhum"]],
      ["Em que estádio foi a final de 2026?", ["MetLife Stadium", "Estádio Azteca", "Rose Bowl", "AT&T Stadium"]],
      ["Quem venceu a Copa anterior, em 2022?", ["Argentina", "França", "Croácia", "Brasil"]],
      ["Em que países será a Copa de 2030, a do centenário?", ["Espanha, Portugal e Marrocos", "Uruguai", "Arábia Saudita", "Brasil"]],
      ["Quantas vagas diretas a América do Sul teve em 2026?", ["6", "4", "5", "8"]],
      ["De quanto em quanto tempo acontece a Copa do Mundo?", ["4 anos", "2 anos", "3 anos", "5 anos"]]
    ]
  },
  {
    autor: 20, // Bruno
    titulo: "Seleção brasileira de hoje", categoria: "esportes",
    etiquetas: ["futebol", "seleção", "brasil"],
    descricao: "Técnico, capitão e camisa 10: o que você sabe da seleção?",
    // Feito em 2024, antes da trava de "hoje" no envio (ela barra
    // títulos assim hoje): o "de hoje" do título é que envelheceu.
    criado: "2024-08-20",
    situacao: "revisao", moderacao_por: "denuncias",
    moderacao_motivo: "Denunciado por 3 pessoas. Fora do catálogo até um administrador revisar.",
    perguntas: [
      ["Quem é o técnico da seleção brasileira masculina?", ["Dorival Júnior", "Carlo Ancelotti", "Tite", "Fernando Diniz"]],
      ["Quantas Copas do Mundo o Brasil já venceu?", ["5", "4", "6", "3"]],
      ["Em que estádio o Brasil perdeu de 7 a 1 para a Alemanha?", ["Mineirão", "Maracanã", "Arena Corinthians", "Beira-Rio"]],
      ["Qual jogador é o maior artilheiro da história da seleção?", ["Neymar", "Pelé", "Ronaldo", "Romário"]],
      ["De que cor é a camisa titular da seleção?", ["Amarela", "Azul", "Verde", "Branca"]],
      ["Qual é o apelido da seleção brasileira?", ["Canarinho", "Tricolor", "Fúria", "Celeste"]],
      ["Em que ano o Brasil ganhou o primeiro ouro olímpico no futebol masculino?", ["2016", "2012", "2000", "1996"]],
      ["Qual seleção é a maior rival do Brasil na América do Sul?", ["Argentina", "Uruguai", "Chile", "Colômbia"]],
      ["Quem fez o gol do penta na final de 2002?", ["Ronaldo", "Rivaldo", "Ronaldinho", "Kaká"]],
      ["Em que país foi a Copa de 2022?", ["Catar", "Rússia", "Brasil", "Estados Unidos"]]
    ],
    denuncias: [21, 22, 23].map((quem) => ({
      quem,
      detalhe: "A resposta do técnico está desatualizada: o Dorival saiu em 2025, hoje o técnico é o Carlo Ancelotti.",
      triagem: "duvida",
      triagem_motivo: "O técnico é um fato que muda com o tempo, e o quiz é de 2024: a resposta pode ter mudado depois. Um humano precisa conferir.",
      sugestao: "Se o técnico mudou depois de 2024, o quiz não está errado, está datado: em vez de mudar o gabarito, renomear para “Seleção brasileira em 2024” e devolver ao catálogo.",
      recado: "Seu quiz voltou ao catálogo como “Seleção brasileira em 2024”. As respostas valem para quando você o criou; o “de hoje” é que podia confundir quem joga agora.",
      titulo: "Seleção brasileira em 2024",
      suspeitas: [1]
    }))
  },
  {
    autor: 16, // Enzo
    titulo: "Curiosidades do planeta", categoria: "geografia",
    etiquetas: ["geografia", "curiosidades", "mundo"],
    descricao: "Montanhas, rios, desertos e capitais: o planeta em dez perguntas.",
    // A pergunta 4 tem duas leituras, e as duas respostas estão nas
    // alternativas. A IA recusou PERGUNTANDO o que o autor quis
    // dizer; a contestação é a resposta dele. O moderador decide
    // lendo a explicação, sem precisar entender do assunto.
    situacao: "revisao", moderacao_por: "contestacao",
    moderacao_motivo: "A pergunta 4 tem duas respostas possíveis: medindo do nível do mar, a montanha mais alta é o Everest; da base ao topo, é o Mauna Kea, e as duas estão nas alternativas. O que você quis dizer?",
    contestacao: "Quis dizer a altura a partir do nível do mar, que é como os livros e os mapas medem montanha. Aí é o Everest. Pus o Mauna Kea de propósito, como pegadinha para quem conhece a outra medida.",
    // O que a IA sugere responder (migração 032): a explicação faz
    // sentido, mas quem joga só vê a pergunta.
    resposta: {
      decisao: "manter",
      sugestao: "Manter a recusa: a explicação faz sentido, mas quem joga só vê a pergunta, e as duas leituras continuam valendo. Pedir para escrever “medida a partir do nível do mar” na pergunta 4.",
      recado: "Entendemos o que você quis dizer, mas quem joga só vê a pergunta. Escreva “medida a partir do nível do mar” no enunciado da pergunta 4 e envie de novo: aí o Everest fica sendo a única resposta certa."
    },
    suspeitas: [4],
    perguntas: [
      ["Qual é o menor país do mundo?", ["Vaticano", "Mônaco", "San Marino", "Liechtenstein"]],
      ["Qual rio tem o maior volume de água do mundo?", ["Amazonas", "Nilo", "Yangtzé", "Mississippi"]],
      ["Qual é o maior deserto quente do mundo?", ["Saara", "Kalahari", "Gobi", "Atacama"]],
      ["Qual é a montanha mais alta do mundo?", ["Everest", "Mauna Kea", "K2", "Aconcágua"]],
      ["Qual é a capital da Austrália?", ["Camberra", "Sydney", "Melbourne", "Perth"]],
      ["Qual é o oceano mais profundo?", ["Pacífico", "Atlântico", "Índico", "Ártico"]],
      ["Qual é o único país cortado pela linha do Equador e pelo Trópico de Capricórnio?", ["Brasil", "Equador", "Colômbia", "Peru"]],
      ["Em que país fica a maior parte do deserto do Atacama?", ["Chile", "Peru", "Bolívia", "Argentina"]],
      ["Qual é o maior país do mundo em área?", ["Rússia", "Canadá", "China", "Estados Unidos"]],
      ["Qual continente tem mais países?", ["África", "Europa", "Ásia", "América"]]
    ]
  },
  {
    autor: 18, // Davi
    titulo: "Brasil em números", categoria: "geografia",
    etiquetas: ["brasil", "dados", "mapa"],
    descricao: "População, área, estados: o Brasil em dados.",
    situacao: "publicado", moderacao_por: "ia",
    moderacao_motivo: "Tudo certo com o quiz.",
    perguntas: [
      ["Segundo o Censo 2022 do IBGE, qual é a população do Brasil?", ["Cerca de 211 milhões", "Cerca de 203 milhões", "Cerca de 180 milhões", "Cerca de 250 milhões"]],
      ["Quantos estados tem o Brasil, sem contar o Distrito Federal?", ["26", "27", "25", "24"]],
      ["Qual é o estado mais populoso?", ["São Paulo", "Minas Gerais", "Rio de Janeiro", "Bahia"]],
      ["Qual é a área aproximada do Brasil?", ["8,5 milhões de km²", "5 milhões de km²", "12 milhões de km²", "3 milhões de km²"]],
      ["Qual é a capital do Brasil?", ["Brasília", "Rio de Janeiro", "São Paulo", "Salvador"]],
      ["Com quantos países o Brasil faz fronteira?", ["10", "8", "12", "6"]],
      ["Qual é o maior estado em área?", ["Amazonas", "Pará", "Mato Grosso", "Minas Gerais"]],
      ["Qual é o menor estado em área?", ["Sergipe", "Alagoas", "Rio de Janeiro", "Espírito Santo"]],
      ["Qual é a cidade mais populosa do Brasil?", ["São Paulo", "Rio de Janeiro", "Brasília", "Salvador"]],
      ["Quantas regiões oficiais tem o Brasil?", ["5", "4", "6", "7"]]
    ],
    denuncias: [{
      quem: 19,
      detalhe: "O Censo 2022 do IBGE deu cerca de 203 milhões de habitantes. A resposta marcada (211 milhões) não é a do Censo 2022, que a pergunta cita.",
      triagem: "procede",
      triagem_motivo: "A pergunta cita o Censo 2022, que registrou cerca de 203 milhões; a alternativa marcada está errada.",
      sugestao: "Pedir ao autor que corrija o gabarito da pergunta 1.",
      recado: "Na pergunta 1, o Censo 2022 do IBGE registrou cerca de 203 milhões de habitantes. Corrija o gabarito e envie de novo.",
      suspeitas: [1]
    }]
  }
];

// Só a fila (npm run semear:fila): refaz os exemplos acima sem
// apagar e recriar o catálogo inteiro.
const SO_FILA = process.argv.includes("--fila");

// Os títulos que um exemplo da fila pode ter: o original e o que a IA
// sugere (se o administrador já tiver renomeado numa rodada anterior).
const TITULOS_DA_FILA = FILA_DEMO.flatMap((q) => [
  q.titulo,
  ...(q.denuncias ?? []).map((d) => d.titulo).filter(Boolean)
]);

// ---------- Sorteio reprodutível ----------
//
// Math.random daria um catálogo diferente a cada execução. Com
// semente fixa, rodar de novo produz exatamente os mesmos
// números — o que facilita comparar a tela antes e depois de
// uma mudança de layout.
function sorteador(semente) {
  let estado = semente >>> 0;
  return () => {
    // mulberry32: curto, rápido e bom o bastante para dado de
    // demonstração. Não serve para nada que envolva segurança.
    estado = (estado + 0x6d2b79f5) >>> 0;
    let t = estado;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sortear = sorteador(2026);

const APELIDOS = [
  "Luiza", "Pedrão", "Gabi_quiz", "Rafa", "Tiago", "Mari", "Duda", "Kauã",
  "Bia", "Léo", "Nina", "Caio", "Júlia", "Theo", "Lara", "Enzo", "Manu",
  "Davi", "Isa", "Bruno", "Sofia", "Heitor", "Alice", "Vini", "Clara",
  "Otto", "Helena", "Ravi", "Cecília", "Benício"
];
const entre = (min, max) => min + Math.floor(sortear() * (max - min + 1));

// Quantas contas de jogador também são autoras de quiz.
const AUTORES = 12;

// O autor sai do TÍTULO (uma soma das letras), não do sorteio:
// rodar de novo dá o mesmo autor para o mesmo quiz, mesmo que a
// lista mude de ordem. Posição 0 é a conta demo; as outras, os
// primeiros jogadores.
function autorDe(titulo, demoId, contas) {
  const soma = [...titulo].reduce((s, letra) => s + letra.codePointAt(0), 0);
  const posicao = soma % (AUTORES + 1);
  return posicao === 0 ? demoId : contas[posicao - 1];
}

function embaralhar(lista) {
  const copia = [...lista];
  for (let i = copia.length - 1; i > 0; i--) {
    const j = Math.floor(sortear() * (i + 1));
    [copia[i], copia[j]] = [copia[j], copia[i]];
  }
  return copia;
}

// Transforma ("hoje" | "semana" | "antigo", fração de 0 a 1) numa
// data, dentro do banco:
//   hoje    entre a meia-noite e agora;
//   semana  entre o começo da semana e a meia-noite de hoje (na
//           segunda-feira esse intervalo é vazio, e cai em hoje);
//   antigo  de 8 a 60 dias atrás — sempre antes desta semana.
const QUANDO = `
  CASE x.quando
    WHEN 'hoje'   THEN inicio_do_dia() + (now() - inicio_do_dia()) * x.f
    WHEN 'semana' THEN inicio_da_semana() + (inicio_do_dia() - inicio_da_semana()) * x.f
    ELSE now() - make_interval(days => 8 + floor(x.f * 52)::int)
  END`;

async function semear() {
  const cliente = await pool.connect();

  try {
    await cliente.query("BEGIN");

    // 1. Fora o que não abre sala (não no modo só-fila: lá não se
    // mexe em nada além dos exemplos).
    const { rowCount: removidos } = SO_FILA ? { rowCount: 0 } : await cliente.query(
      `DELETE FROM quizzes q
        WHERE NOT EXISTS (
          SELECT 1 FROM perguntas p WHERE p.quiz_id = q.id AND p.ativa
        )`
    );

    // A conta demo: reaproveita se existir. O semear.js original
    // apaga e recria a conta, o que levaria junto quizzes que
    // você tenha feito nela — aqui não há motivo para isso.
    let { rows: usuarios } = await cliente.query(
      "SELECT id FROM usuarios WHERE email = $1",
      [EMAIL]
    );

    if (usuarios.length === 0) {
      ({ rows: usuarios } = await cliente.query(
        `INSERT INTO usuarios (nome, email, senha_hash)
         VALUES ($1, $2, $3) RETURNING id`,
        ["Apresentador Demo", EMAIL, await gerarHash(SENHA)]
      ));
    }

    const usuarioId = usuarios[0].id;

    // Contas dos jogadores de demonstração. ON CONFLICT reaproveita
    // quem já existe, para o script poder rodar de novo. O hash é
    // calculado uma vez só: scrypt é lento de propósito, e trinta
    // hashes seriam trinta vezes essa lentidão à toa.
    const hashJogador = await gerarHash(SENHA);
    const contas = [];

    for (const [i, apelido] of APELIDOS.entries()) {
      const { rows } = await cliente.query(
        `INSERT INTO usuarios (nome, email, senha_hash)
         VALUES ($1, $2, $3)
         ON CONFLICT (email) DO UPDATE SET nome = EXCLUDED.nome
         RETURNING id`,
        [apelido, `jogador${i + 1}@quiz.dev`, hashJogador]
      );
      contas.push(rows[0].id);
    }

    // Rodar de novo não duplica: some a versão anterior de cada
    // quiz deste catálogo antes de criar a nova.
    if (SO_FILA) {
      // Só os exemplos da fila, e as notificações deles.
      await cliente.query(
        "DELETE FROM notificacoes WHERE usuario_id = ANY($1) AND quiz_titulo = ANY($2)",
        [contas, TITULOS_DA_FILA]
      );
      await cliente.query(
        "DELETE FROM quizzes WHERE usuario_id = ANY($1) AND titulo = ANY($2)",
        [contas, TITULOS_DA_FILA]
      );
      await criarFila(cliente, contas);
      await cliente.query("COMMIT");
      console.log(`Fila de moderação refeita: ${FILA_DEMO.length} exemplos, um em cada aba.`);
      return;
    }

    const titulos = [...CATALOGO.map((q) => q.titulo), ...TITULOS_DA_FILA];
    await cliente.query(
      // usuario_id nulo: o quiz "sem autor" de uma rodada anterior.
      "DELETE FROM quizzes WHERE (usuario_id = ANY($1) OR usuario_id IS NULL) AND titulo = ANY($2)",
      [[usuarioId, ...contas], titulos]
    );
    await cliente.query("DELETE FROM notificacoes WHERE usuario_id = ANY($1)", [[usuarioId, ...contas]]);

    // 2. Os quizzes. A ordem de criação também é embaralhada:
    // senão "Todos os quizzes", que ordena pelo mais novo,
    // apareceria agrupado por categoria.
    for (const quiz of embaralhar(CATALOGO)) {
      const { rows: criados } = await cliente.query(
        // Publicados direto, sem passar pela IA: é conteúdo do
        // próprio projeto, escrito à mão. 'semente' no moderacao_por
        // deixa isso registrado.
        `INSERT INTO quizzes (usuario_id, titulo, descricao, categoria, tema, etiquetas,
                              situacao, moderacao_por, moderacao_em)
         VALUES ($1, $2, $3, $4, $2, $5, 'publicado', 'semente', now()) RETURNING id`,
        [autorDe(quiz.titulo, usuarioId, contas), quiz.titulo, quiz.descricao, quiz.categoria, quiz.etiquetas]
      );
      const quizId = criados[0].id;

      for (const [ordem, [enunciado, alternativas]] of quiz.perguntas.entries()) {
        const { rows: perguntas } = await cliente.query(
          `INSERT INTO perguntas (quiz_id, ordem, enunciado, segundos)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [quizId, ordem, enunciado, 20]
        );

        // A correta vem primeiro na lista acima; aqui ela vai
        // para uma posição sorteada. Sem isso, a resposta seria
        // sempre a alternativa A.
        const correta = alternativas[0];
        for (const [posicao, texto] of embaralhar(alternativas).entries()) {
          await cliente.query(
            `INSERT INTO alternativas (pergunta_id, ordem, texto, correta)
             VALUES ($1, $2, $3, $4)`,
            [perguntas[0].id, posicao, texto, texto === correta]
          );
        }
      }

      // 3. Histórico inventado (tabela ACESSOS, lá em cima). Cada
      // acesso vira uma linha com QUANDO ("antigo", "semana" ou
      // "hoje") e uma fração sorteada, e é o banco que transforma
      // isso em data — as funções inicio_do_dia() e
      // inicio_da_semana() são as mesmas que as fileiras usam para
      // contar, então o dado cai sempre do lado certo da linha.
      const [antigos, naSemana, hojeAcessos] = ACESSOS[quiz.titulo] ?? [entre(3, 18), 0, 0];
      const acessos = [
        ...Array.from({ length: antigos }, () => ({ quando: "antigo", f: sortear() })),
        ...Array.from({ length: naSemana }, () => ({ quando: "semana", f: sortear() })),
        ...Array.from({ length: hojeAcessos }, () => ({ quando: "hoje", f: sortear() }))
      ];

      await cliente.query(
        `INSERT INTO aberturas (quiz_id, ocorrido_em)
         SELECT $1, ${QUANDO}
           FROM jsonb_to_recordset($2::jsonb) AS x(quando text, f float8)`,
        [quizId, JSON.stringify(acessos)]
      );

      await cliente.query("UPDATE quizzes SET partidas = $2 WHERE id = $1", [quizId, acessos.length]);

      // 4. Partidas jogadas e notas. Cada quiz tem uma QUALIDADE
      // sorteada que puxa as notas dele para cima ou para baixo
      // — com todas as notas sorteadas igual, todo quiz teria
      // média perto de 3 e a nota não diria nada.
      const qualidade = 2.5 + sortear() * 2.5;
      const jogos = entre(2, 18);
      const resultados = [];
      const notas = [];

      for (let i = 0; i < jogos; i++) {
        const jogadorId = `demo-${quizId}-${i}`;
        const sala = `DEMO${quizId}`;

        // Um quarto das partidas é de hoje, um quarto desta
        // semana e o resto mais antigo: assim o ranking de hoje, o
        // da semana e o geral saem diferentes, e nenhum vazio.
        const sorte = sortear();
        const quando = sorte < 0.25 ? "hoje" : sorte < 0.5 ? "semana" : "antigo";

        const quem = entre(0, APELIDOS.length - 1);
        const acertos = entre(2, 10);

        resultados.push({
          sala,
          jogador_id: jogadorId,
          apelido: APELIDOS[quem],
          // Dois em cada dez jogam sem conta: jogam, mas ficam
          // fora do ranking — como acontece de verdade.
          usuario_id: sortear() < 0.8 ? contas[quem] : null,
          // A mesma conta da partida (pontuacao.js), para os
          // números de demonstração caberem na escala real: cada
          // acerto numa pergunta de 20 s, respondido num instante
          // sorteado dentro do prazo.
          pontos: Array.from({ length: acertos }, () => pontosDoAcerto(20, entre(1000, 18000)))
            .reduce((a, b) => a + b, 0),
          // Nem todo mundo ganha: a posição é sorteada entre os que
          // jogaram, com o 1º lugar mais raro que os outros juntos.
          posicao: 1 + Math.floor(sortear() ** 1.3 * Math.min(jogos, 8)),
          quando,
          f: sortear()
        });

        // Sete em cada dez avaliam.
        if (sortear() < 0.7) {
          const nota = Math.min(5, Math.max(1, Math.round(qualidade + (sortear() - 0.5) * 2)));
          notas.push({ sala, jogador_id: jogadorId, nota });
        }
      }

      await cliente.query(
        `INSERT INTO resultados (quiz_id, sala, jogador_id, apelido, pontos, posicao, usuario_id, terminado_em)
         SELECT $1, x.sala, x.jogador_id, x.apelido, x.pontos, x.posicao, x.usuario_id,
                ${QUANDO}
           FROM jsonb_to_recordset($2::jsonb)
             AS x(sala text, jogador_id text, apelido text, pontos int,
                  posicao int, usuario_id int, quando text, f float8)`,
        [quizId, JSON.stringify(resultados)]
      );

      if (notas.length > 0) {
        await cliente.query(
          `INSERT INTO avaliacoes (quiz_id, sala, jogador_id, nota)
           SELECT $1, x.sala, x.jogador_id, x.nota
             FROM jsonb_to_recordset($2::jsonb) AS x(sala text, jogador_id text, nota int)`,
          [quizId, JSON.stringify(notas)]
        );
      }
    }

    // 5. As capas ilustradas (db/capas/), para os quizzes que têm.
    const capas = await aplicarCapasDoCatalogo(cliente);

    // 6a. Dois autores que publicam como anônimos (Gabi_quiz e Caio).
    await cliente.query(
      "UPDATE usuarios SET anonimo = (id = ANY($1)) WHERE id = ANY($2)",
      [[contas[2], contas[11]], contas]
    );

    // 6b. Um quiz cuja conta foi apagada: aparece como "Autor
    // desconhecido". Depois das capas, que procuram pelo autor.
    await cliente.query(
      "UPDATE quizzes SET usuario_id = NULL WHERE titulo = 'Sistema Solar' AND usuario_id = ANY($1)",
      [[usuarioId, ...contas]]
    );

    // 6c. A fila de moderação, com as notificações dos autores.
    await criarFila(cliente, contas);

    await cliente.query("COMMIT");

    console.log(`${capas} capa(s) ilustrada(s) aplicada(s).`);
    console.log(`Removidos ${removidos} quiz(zes) sem pergunta.`);
    console.log(`Criados ${CATALOGO.length} quizzes, de autores variados.`);
    console.log(`Fila de moderação: ${FILA_DEMO.length} exemplos, um em cada aba.`);
    console.log(`Conta de demonstração: ${EMAIL} (senha: ${SENHA}).`);
  } catch (erro) {
    await cliente.query("ROLLBACK");
    throw erro;
  } finally {
    cliente.release();
  }
}

/**
 * Os exemplos da fila de moderação (FILA_DEMO), com perguntas,
 * denúncias, contestação e as notificações que o autor teria recebido.
 */
async function criarFila(cliente, contas) {
  for (const exemplo of FILA_DEMO) {
    const autor = contas[exemplo.autor - 1];
    const { rows: [criado] } = await cliente.query(
      `INSERT INTO quizzes (usuario_id, titulo, descricao, categoria, tema, etiquetas, situacao,
                            moderacao_por, moderacao_motivo, moderacao_em, sugestao_ia, recado_ia,
                            partidas, criado_em)
       VALUES ($1, $2, $3, $4, $2, $5, $6, $7, $8, now() - interval '5 hours', $9, $10, $11,
               COALESCE($12::timestamptz, now()))
       RETURNING id`,
      [autor, exemplo.titulo, exemplo.descricao, exemplo.categoria, exemplo.etiquetas,
       exemplo.situacao, exemplo.moderacao_por, exemplo.moderacao_motivo,
       exemplo.sugestao ?? null, exemplo.recado ?? null,
       exemplo.situacao === "publicado" || exemplo.moderacao_por === "denuncias" ? entre(20, 60) : 0,
       exemplo.criado ?? null]
    );

    const ids = [];
    for (const [ordem, [enunciado, alternativas]] of exemplo.perguntas.entries()) {
      const { rows: [pergunta] } = await cliente.query(
        "INSERT INTO perguntas (quiz_id, ordem, enunciado, segundos) VALUES ($1, $2, $3, 20) RETURNING id",
        [criado.id, ordem, enunciado]
      );
      ids.push(pergunta.id);
      const correta = alternativas[0];
      for (const [posicao, texto] of embaralhar(alternativas).entries()) {
        await cliente.query(
          "INSERT INTO alternativas (pergunta_id, ordem, texto, correta) VALUES ($1, $2, $3, $4)",
          [pergunta.id, posicao, texto, texto === correta]
        );
      }
    }
    // A IA aponta pelo número da pergunta; o banco guarda o id.
    const paraIds = (numeros = []) => numeros.map((n) => ids[n - 1]);

    if (exemplo.suspeitas) {
      await cliente.query("UPDATE quizzes SET perguntas_suspeitas = $2 WHERE id = $1",
        [criado.id, paraIds(exemplo.suspeitas)]);
    }

    for (const d of exemplo.denuncias ?? []) {
      await cliente.query(
        `INSERT INTO denuncias (quiz_id, usuario_id, motivo, detalhe, triagem, triagem_motivo,
                                sugestao, recado, perguntas_suspeitas, titulo_sugerido, criada_em)
         VALUES ($1, $2, 'outro', $3, $4, $5, $6, $7, $8, $9, now() - interval '3 hours')`,
        [criado.id, contas[d.quem - 1], d.detalhe, d.triagem, d.triagem_motivo,
         d.sugestao, d.recado, paraIds(d.suspeitas), d.titulo ?? null]
      );
    }

    // A contestação: a recusa (já lida, ele respondeu a ela) e o
    // pedido do autor, que espera o moderador.
    if (exemplo.contestacao) {
      await cliente.query(
        `INSERT INTO contestacoes (quiz_id, usuario_id, versao, mensagem, motivo_recusa, criada_em,
                                  analise, decisao_ia, sugestao, recado)
         VALUES ($1, $2, 0, $3, $4, now() - interval '1 day', $5, $6, $7, $8)`,
        [criado.id, autor, exemplo.contestacao, exemplo.moderacao_motivo,
         exemplo.resposta ? "pronta" : "sem-ia", exemplo.resposta?.decisao ?? null,
         exemplo.resposta?.sugestao ?? null, exemplo.resposta?.recado ?? null]
      );
      await cliente.query(
        `INSERT INTO notificacoes (usuario_id, quiz_id, quiz_titulo, tipo, mensagem, criada_em, lida_em)
         VALUES ($1, $2, $3, 'recusado', $4, now() - interval '2 days', now() - interval '1 day'),
                ($1, $2, $3, 'contestacao-enviada', $5, now() - interval '1 day', now() - interval '1 day')`,
        [autor, criado.id, exemplo.titulo, exemplo.moderacao_motivo, exemplo.contestacao]
      );
      continue;
    }

    const tipo = exemplo.moderacao_por === "denuncias" ? "tirado-do-ar"
      : exemplo.situacao === "revisao" ? "em-revisao" : null;
    if (tipo) {
      await cliente.query(
        `INSERT INTO notificacoes (usuario_id, quiz_id, quiz_titulo, tipo, mensagem, criada_em)
         VALUES ($1, $2, $3, $4, $5, now() - interval '5 hours')`,
        [autor, criado.id, exemplo.titulo, tipo, exemplo.moderacao_motivo]
      );
    }
  }
}

semear()
  .catch((erro) => {
    console.error("Falhou:", erro.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
