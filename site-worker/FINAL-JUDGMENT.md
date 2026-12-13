# Grand Finale — The Final Judgment

O Worker `project-runway-fau` publica `index.html` e `finale.mjs` e atende `/finale-guests` e `/validate-finale` no mesmo endereço `project-runway-fau.thiago-faust.workers.dev`. A configuração está no `wrangler.jsonc` da raiz. O deploy da `main` atualiza a interface e a API juntos. O Worker `project-runway-fau-counter` continua atendendo às atualizações do contador com a configuração em `workroom-worker/wrangler.jsonc`.

## Antes de publicar a final

Configure os dois segredos em **Settings → Variables and Secrets** no Worker **project-runway-fau**:

- `FIRESTORE_SERVICE_ACCOUNT` com o JSON da conta de serviço do Firebase. A conta precisa ler `config/estado`, `perfis`, `admins` e `looks`, e ler/gravar em `finale_guest_private`. As configurações e credenciais do Worker do contador continuam separadas.
- `FINALE_BALLOT_KEY` com 32 bytes aleatórios codificados em Base64. Se já houver boletins cifrados, mantenha a chave usada para gravá-los.

As regras do Firestore devem manter `finale_guest_private/{round}/ballots/{uid}` inacessível por SDK de cliente. Confira regras recursivas mais abrangentes, pois uma permissão coincidente prevalece sobre um `allow` negativo. Apenas a Direção deve atualizar `config/estado` e publicar em `ranking_publico` ou `ranking_historico_publico`. O Worker usa a conta de serviço para os boletins e o token da própria Direção para as notas oficiais.

Confirme os acessos com contas de teste antes da abertura. Este projeto não contém o ruleset completo da produção.

O Worker cria os registros de convidados sob demanda. O histórico dos jurados continua na estrutura existente. A participação mínima começa em um boletim completo. A Direção pode ajustá-la dentro do elenco elegível. Com zero boletins válidos, a média ponderada fica pendente e o pódio continua bloqueado.

A regra para os boletins, integrada ao bloco `match /databases/{database}/documents` do ruleset existente, pode usar este padrão:

```text
match /finale_guest_private/{document=**} {
  allow read, write: if false;
}
```

A coleção pode ser criada diretamente pelo Worker, com um documento cifrado por avaliador e rodada. Rascunhos salvos em paralelo por avaliadores diferentes usam documentos independentes.
