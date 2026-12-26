# Fox Designer Licensing

Sistema inicial de licenças para plugins Minecraft (Spigot/Paper 1.8.8+):
- API Node.js + SQLite.
- Painel web simples protegido por `ADMIN_TOKEN`.
- Licenças vitalícias ou com data de expiração.
- Revogação/reativação e limpeza do vínculo.
- Vínculo por IP/domínio + porta, feito no primeiro uso ou pré-configurado.
- Exemplo de plugin Bukkit compilado para Java 8.

## 1. Publicar a API no Render

1. Envie esta pasta para um repositório GitHub.
2. No Render, crie um serviço usando **Blueprint** e selecione o repositório (ele lê `render.yaml`).
3. Defina `ADMIN_TOKEN` como uma senha longa e aleatória. Não compartilhe esse token.
4. Faça o deploy. O disco persistente mantém o banco SQLite entre deploys.
5. Abra `https://SEU-SERVICO.onrender.com/` e entre com o token.

> Importante: no plano gratuito do Render, a disponibilidade e os discos podem ter limitações conforme as regras atuais do provedor. Para produção, confirme que o serviço tem armazenamento persistente habilitado e faça backups do banco.

## 2. Criar uma licença

No painel, informe:
- **Identificador do plugin**: por exemplo `FoxPets`. Esse texto deve ser exatamente igual ao `product` no `config.yml` do plugin.
- Cliente, opcional.
- IP e porta, opcionais. Se deixar em branco, a licença será vinculada ao primeiro IP/porta enviado pelo plugin.
- Data de validade, opcional. Em branco significa vitalícia.

Copie a chave gerada para o cliente.

## 3. Configurar o plugin

Edite `minecraft-plugin/src/main/resources/config.yml`:
- `product`: identificador exato usado no painel.
- `license-key`: chave emitida no painel.
- `api-url`: URL do seu serviço Render, sem barra final.
- `server-address`: IP público ou domínio usado para entrar no servidor.
- `server-port`: porta pública do Minecraft.

O exemplo verifica ao iniciar e novamente a cada 5 minutos. Se não conseguir validar, desativa o plugin. Para produção, adapte o comportamento de indisponibilidade de rede conforme sua política comercial.

## 4. Compilar o exemplo

É necessário ter JDK 8+ e Maven instalados:
```bash
cd minecraft-plugin
mvn clean package
```
O JAR será gerado em `minecraft-plugin/target/fox-license-example-1.0.0.jar`.

## API

`POST /api/v1/validate`
```json
{
  "license_key": "FOX-ABC123-DEF456-GHI789",
  "product": "FoxPets",
  "server_ip": "mc.exemplo.com",
  "server_port": 25565
}
```

Rotas administrativas exigem o cabeçalho `x-admin-token: SEU_ADMIN_TOKEN`:
- `GET /api/admin/licenses`
- `POST /api/admin/licenses`
- `PATCH /api/admin/licenses/:id` com `{"active":false}`, `{"active":true}`, `{"clear_binding":true}` ou `{"expires_at":null}`
- `GET /api/admin/events`

## Segurança: leia antes de vender

Este é um ponto de partida funcional, não uma proteção impossível de quebrar. O endereço IP/domínio e a porta são informados pelo próprio plugin; alguém com conhecimento pode modificar um JAR para falsificar a validação. Para elevar a proteção antes de uso comercial: assine respostas com HMAC/Ed25519, use HTTPS, implemente rate limiting, auditoria/backups, proteção contra replay e validação independente do servidor de jogo. Não coloque `ADMIN_TOKEN` dentro do plugin. Não existe método que torne um plugin Java impossível de copiar ou modificar.
