# Deploy 24/7 Gratuito na Cloudflare (Workers + D1)

Esta versão roda **online 24 horas por dia**, **nunca hiberna** e usa **banco SQL permanente (Cloudflare D1)** — resolvendo o problema do plano gratuito do Render (que dorme em 15 min e apaga o SQLite ao reiniciar).

**Custo:** R\$ 0 / **sem cartão de crédito**.  
**Limites gratuitos:** 100.000 requisições/dia, 5M leituras/dia, 100k escritas/dia e 5 GB no banco D1.

---

## Passo a passo (3 minutos — via terminal no seu PC)

Pré-requisito: ter o [Node.js](https://nodejs.org/) instalado.

### 1. Entrar na pasta do projeto e fazer login na Cloudflare
```bash
npx wrangler login
```
(Vai abrir o navegador para você criar/entrar na sua conta gratuita da Cloudflare.)

### 2. Criar o banco de dados permanente (D1)
```bash
npx wrangler d1 create fox-designer-licensing
```
O terminal vai mostrar um `database_id` (ex.: `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`).  
Abra o arquivo `wrangler.jsonc` e substitua `"SUBSTITUA_PELO_ID_DO_SEU_D1"` por esse ID.

### 3. Criar as tabelas no banco D1
```bash
npx wrangler d1 execute fox-designer-licensing --remote --file=./schema.sql
```
*(Mesmo se pular este passo, o Worker também cria as tabelas automaticamente na primeira requisição.)*

### 4. Definir sua senha do painel (`ADMIN_TOKEN`)
```bash
npx wrangler secret put ADMIN_TOKEN
```
Cole uma senha longa e aleatória quando pedir e pressione Enter.

### 5. Publicar online 24/7
```bash
npx wrangler deploy
```
Pronto! O terminal vai exibir a URL pública, no formato:
```
https://fox-designer-licensing.SEU-SUBDOMINIO.workers.dev
```

---

## Após publicar

1. Abra a nova URL no navegador e entre com seu `ADMIN_TOKEN`.
2. Teste `https://SUA-URL.workers.dev/health` (deve retornar `{"ok":true,"service":"Fox Designer Licensing"}`).
3. Atualize o `api-url` no `config.yml` dos seus plugins Minecraft para a nova URL (sem barra no final).
4. **Dica de backup:** você pode exportar o banco D1 quando quiser com:
   ```bash
   npx wrangler d1 export fox-designer-licensing --remote --output=backup.sql
   ```
