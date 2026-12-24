# Conferência de tabelas de preço

Protótipo que lê tabelas de preço de fornecedores em PDF e entrega uma planilha conferida, com produto, variação e preço.

A IA só transcreve. Quem confere é o código, e quem decide é uma pessoa.

1. **Enviar:** até 3 PDFs por vez, com 4 MB e 10 páginas cada.
2. **Ler:** a IA (Google Gemini) lê as imagens das páginas. O código faz uma segunda leitura independente, pelo texto do PDF ou por OCR nas páginas escaneadas.
3. **Conferir:** as regras comparam as duas leituras e separam os preços em liberado, alerta, conferir, bloqueado e sem preço, com o recorte do PDF ao lado.
4. **Revisar e exportar:** a pessoa decide, confirma e baixa o Excel.

## Publicar na Vercel

**1. Código no GitHub.** Crie um repositório vazio, clique em *uploading an existing file* e arraste **o conteúdo** desta pasta (não a pasta em si). O `vercel.json` precisa ficar na raiz do repositório.

**2. Projeto na Vercel.** *Add New > Project*, importe o repositório e deixe as opções de build como estão. Antes de publicar, abra *Environment Variables* e crie:

| Nome | Valor |
| --- | --- |
| `GEMINI_API_KEY` | sua chave do Google AI Studio |

Clique em *Deploy*. A chave fica só na Vercel. Não a coloque em nenhum arquivo do repositório.

**3. Verificar.** Abra `https://SEU-SITE.vercel.app/api/ler`. Deve aparecer `"chave_configurada": true`. Essa página não mostra a chave nem gasta cota.

**4. Testar.** Envie `exemplo/tabela_exemplo.pdf`. O esperado é **105 linhas, 2 pendências** e "Lido pela IA agora".

Mudou uma variável? Ela só vale depois de um novo deploy: *Deployments > ... > Redeploy*.

## Limite de uso

O limite conta páginas lidas pela IA. O PDF de exemplo usa 5.

| Variável (opcional) | Padrão | Para quê |
| --- | --- | --- |
| `LIMITE_PAGINAS_DIA` | 60 | total do site por dia |
| `LIMITE_PAGINAS_VISITANTE` | 30 | por visitante, por dia |
| `GEMINI_MODELO` | `gemini-3.8-flash` | modelo principal |
| `GEMINI_MODELO_RESERVA` | `gemini-3.5-flash-lite` | modelo reserva |
| `GEMINI_RACIOCINIO` | `low` | `low`, `medium` ou `high`: mais alto pode ler melhor, mas demora mais |

Sem banco conectado, a contagem fica na memória do servidor e é **aproximada**: zera quando a Vercel reinicia a função. Para um limite exato, conecte um Redis em *Storage > Upstash for Redis*, ligue-o ao projeto e refaça o deploy. O código o reconhece sozinho.

Com a chave em um projeto do Google **sem faturamento ativado**, a cota gratuita do Google também funciona como teto.

Tentativas que o Gemini recusa não gastam o limite do site.

## Quando a IA demora ou falha

O PDF inteiro vai em **uma chamada**, para economizar a cota gratuita do Google, que é contada por pedido e por modelo.

1. Tenta o modelo principal (`GEMINI_MODELO`), até 3 vezes.
2. Se ele estiver sobrecarregado ou sem cota, passa para o reserva (`GEMINI_MODELO_RESERVA`), até 3 vezes.
3. Se nenhum responder, mostra o motivo e o botão *Tentar de novo*.

A tela mostra o cronômetro, o motivo de cada espera e, no fim, o modelo que leu. No PDF de exemplo aparece também *Usar a leitura guardada*, que nunca entra sozinha.

## Rodar no computador (opcional)

Com o Node.js 22 ou mais novo, copie `.env.example` com o nome `.env`, preencha a chave e rode `npm run local`. Abra http://localhost:3000. Para testar a função da IA sem gastar cota: `npm test`.

## Onde está cada coisa

| Arquivo | O que faz |
| --- | --- |
| `api/ler.mjs` | única parte no servidor: guarda as instruções da IA, chama o Gemini e controla o limite |
| `public/ia.js` | envia as páginas para a leitura e controla as tentativas |
| `public/motor.js` | segunda leitura pelo código e regras |
| `public/app.js` | telas e decisões |
| `public/planilha.js` | gera o Excel |
| `public/lib/` | bibliotecas abertas: pdf.js, Tesseract, ExcelJS e a fonte Work Sans |

## Limites conhecidos

- É uma demonstração. Envie só tabelas fictícias: no plano gratuito, o Google pode usar o conteúdo enviado, inclusive com revisão humana.
- O plano gratuito da Vercel (Hobby) é para uso pessoal ou não comercial. Uso pela empresa pede plano pago ou outra hospedagem.
- Leituras, decisões e problemas registrados ficam só no navegador de quem usou.
- Não há login, histórico entre meses nem envio automático.
