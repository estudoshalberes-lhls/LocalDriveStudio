# LocalDrive Studio para Windows (app de desktop)

O LocalDrive Studio também roda como programa instalado no computador. A janela usa o mesmo motor do Chrome, então tudo o que funciona no navegador funciona aqui: abrir pastas do disco e salvar direto nelas, vídeos, PDFs, planilhas, música, transferência pelo Wi-Fi etc. Não precisa de internet nem de navegador aberto.

## Instalar

1. Baixe o arquivo **`LocalDrive-Studio-Instalador-<versão>.exe`**:
   - nas **Releases** do repositório (versões marcadas com `v1.0.0`, `v1.1.0`…), ou
   - em **Actions → App de desktop (Windows) → execução mais recente → Artifacts → LocalDrive-Studio-Windows**.
2. Abra o instalador. Como o app ainda não tem assinatura digital, o Windows pode mostrar "O Windows protegeu o computador": clique em **Mais informações → Executar assim mesmo**.
3. Escolha a pasta de instalação e conclua. Ficam atalhos na Área de Trabalho e no Menu Iniciar.

Prefere não instalar? Use **`LocalDrive-Studio-<versão>-portatil.exe`**: é só abrir (dá para levar num pendrive).

Na primeira abertura, o Firewall do Windows pode perguntar se o LocalDrive pode usar a rede. Permita em **redes privadas** se quiser usar "Enviar pelo Wi-Fi" (QR code); sem isso, todo o resto funciona normalmente.

## Onde ficam os dados

As pastas conectadas, notas, playlists e preferências ficam no perfil do Windows, em `%APPDATA%\LocalDrive Studio`. Desinstalar o app não apaga os seus arquivos — o LocalDrive só lê e grava nas pastas que você mesmo abrir.

## Gerar uma nova versão

- **Automático (recomendado):** cada envio ao GitHub que mexe no app gera os `.exe` em *Actions*. Para publicar uma versão, crie uma tag, por exemplo `v1.1.0`; os instaladores vão para a Release.
- **No próprio Windows:**

  ```bash
  bun install
  bun run desktop:win
  ```

  Os arquivos saem em `release/`.
- **Testar sem instalar:** `bun run desktop:start` abre o app de desktop direto da pasta do projeto.

A versão mostrada no instalador vem de `desktopVersion` no `package.json`.

## Atualização automática e assinatura digital

O app instalado verifica as Releases do repositório público
`LocalDriveStudio-releases` ao iniciar (e a cada 6 horas), mostrando um
aviso discreto "Verificando atualizações..." no canto da tela. A nova
versão é baixada em segundo plano e **instalada automaticamente ao fechar
o programa** (ou na hora, em "Instalar agora"), por cima da versão atual,
sem precisar desinstalar — configurações e sessão do Drive são mantidas.
Esse comportamento foi pedido explicitamente pelo Leandro em 2026-12-27,
substituindo a confirmação nativa anterior (item A6 da revisão de
segurança). Dá para desligar em Ferramentas → Verificar atualizações; a
versão portátil não se atualiza sozinha.

O instalador **ainda não tem assinatura digital** (code signing). Enquanto
isso não muda, a integridade da atualização depende da conta do GitHub que
publica as Releases. Passo restante para fechar esse item:

1. Obter um certificado de assinatura de código (OV ou EV) ou usar o
   **Azure Trusted Signing**, e configurar a assinatura no
   `electron-builder` (variáveis `CSC_LINK`/`CSC_KEY_PASSWORD` ou a
   integração do Trusted Signing) no workflow que gera os `.exe`.
2. Restringir o token `RELEASES_TOKEN` ao mínimo: só publicar releases no
   repositório `LocalDriveStudio-releases`, com validade curta e rotação.
3. Proteger a conta do GitHub com 2FA (de preferência chave de hardware).

## Google Drive no app instalado

O login do Google Drive no programa instalado usa o navegador padrão do
computador: ao clicar em conectar, o login abre no navegador, volta para o
app pela porta local (`http://localhost:47821/api/gdrive/auth/callback`) e
a sessão fica salva, renovando sozinha. Para isso funcionar numa versão
publicada, o build precisa embutir as credenciais de um cliente OAuth do
tipo **Desktop**:

1. No [Google Cloud Console](https://console.cloud.google.com/apis/credentials),
   no projeto do Firebase (`analytical-avatar-fvc14`), crie uma credencial
   **ID do cliente OAuth → Tipo de aplicativo: App para computador**
   (Desktop). Não precisa cadastrar URI de redirecionamento: cliente
   Desktop aceita retorno em `localhost` em qualquer porta.
2. No mesmo projeto, em **Google Auth Platform → Data Access (Acesso a
   dados)**, adicione o escopo `https://www.googleapis.com/auth/drive`
   (escopo restrito). Sem ele declarado, a tela de consentimento pode
   concluir o login só com a identidade (openid/email/profile) e a Drive
   API responde 403 "insufficient authentication scopes" — a conta aparece
   conectada, mas "Meu Drive" lista 0 itens. Em modo **Testando**, só
   contas cadastradas como usuários de teste conseguem conceder o escopo.
   Na tela de consentimento, a opção de acesso ao Drive precisa ficar
   **marcada**; o app agora detecta quando ela vem desmarcada e orienta
   desconectar e conectar de novo.
3. No GitHub, em **Settings → Secrets and variables → Actions** do
   repositório, cadastre os secrets `GOOGLE_OAUTH_CLIENT_ID` e
   `GOOGLE_OAUTH_CLIENT_SECRET` com os valores dessa credencial.
4. Publique uma nova versão (tag ou *Run workflow* com a versão). O
   workflow passa os secrets para o build, que grava `google-oauth.json`
   dentro do app. Sem os secrets, o build segue normal, só sem o login
   persistente do Drive no app instalado.

Sobre segurança: pelo modelo do Google para aplicativos instalados, o
"secret" de um cliente OAuth Desktop vai embutido no instalador e **não é
confidencial** — qualquer pessoa com o instalador consegue lê-lo, e ele
sozinho não dá acesso a conta nenhuma (cada usuário autoriza a própria
conta no navegador). O que protege a sessão salva é um segredo aleatório
gerado na primeira abertura em cada computador
(`%APPDATA%\LocalDrive Studio\google-oauth-session-secret.txt`), que sela
o token guardado em disco e nunca sai da máquina.
