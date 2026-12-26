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
`LocalDriveStudio-releases`, baixa a nova versão em segundo plano e **só
instala com confirmação explícita** numa janela do sistema que mostra a
versão e a origem (nada instala sozinho ao fechar o app).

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
