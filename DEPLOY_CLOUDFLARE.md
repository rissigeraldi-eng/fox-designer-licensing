# Deploy 24/7 Gratuito na Cloudflare (Workers + D1)

Esta versão roda **online 24 horas por dia**, **nunca hiberna** e usa **banco SQL permanente (Cloudflare D1)** — resolvendo o problema do plano gratuito do Render (que dorme em 15 min e apaga o SQLite ao reiniciar).

**Custo:** R\$ 0 / **sem cartão de crédito**.  
**Limites gratuitos:** 100.000 requisições/dia, 5M leituras/dia, 100k escritas/dia e 5 GB no banco D1.

---

## Opção A — Sem terminal (direto pelo navegador, ~3 minutos)

1. Crie uma conta gratuita em [dash.cloudflare.com](https://dash.cloudflare.com/) (não pede cartão).
2. **Criar o banco de dados permanente (D1):**
   - No menu lateral, vá em **Storage & Databases → D1 SQL Database → Create**.
   - Dê o nome `fox-designer-licensing` e clique em **Create**.
3. **Importar este repositório:**
   - Vá em **Compute (Workers) → Workers & Pages → Create application → GitHub**.
   - Conecte sua conta GitHub e escolha `rissigeraldi-eng/fox-designer-licensing`.
   - Em **Deploy command**, mantenha `npx wrangler deploy` e clique em **Save and Deploy**.
4. **Ligar o banco `DB` ao Worker:**
   - Abra o Worker `fox-designer-licensing` criado → aba **Bindings → Add binding → D1 database**.
   - **Variable name:** `DB` (exatamente em maiúsculas).
   - Selecione o banco `fox-designer-licensing` e salve.
5. **Definir a senha do painel (`ADMIN_TOKEN`):**
   - Ainda no Worker, vá em **Settings → Variables and Secrets → Add**.
   - **Type:** `Secret`.
   - **Variable name:** `ADMIN_TOKEN`.
   - **Value:** uma senha longa e aleatória.
   - Clique em **Save / Deploy**.

*(As tabelas são criadas automaticamente na primeira requisição da API — você não precisa rodar SQL manualmente.)*

---

## Opção B — Via terminal no seu PC (`wrangler`)

Pré-requisito: ter o [Node.js](https://nodejs.org/) instalado.

```bash
npx wrangler login
npx wrangler d1 create fox-designer-licensing
```
Quando o terminal perguntar se deseja adicionar o binding ao `wrangler.jsonc`, responda **Yes** e garanta que `"binding"` seja `"DB"` (não `fox_designer_licensing`).

Depois execute:
```bash
npx wrangler d1 execute fox-designer-licensing --remote --file=./schema.sql
npx wrangler secret put ADMIN_TOKEN
npx wrangler deploy
```

---

## Após publicar

1. Abra a URL `https://fox-designer-licensing.SEU-SUBDOMINIO.workers.dev` e entre com seu `ADMIN_TOKEN`.
2. Teste `/health` — deve retornar `{"ok":true,"service":"Fox Designer Licensing"}`.
3. Atualize o `api-url` no `config.yml` dos seus plugins Minecraft para a nova URL (sem barra no final).
4. **Dica de backup:** exporte o banco quando quiser com:
   ```bash
   npx wrangler d1 export fox-designer-licensing --remote --output=backup.sql
   ```
