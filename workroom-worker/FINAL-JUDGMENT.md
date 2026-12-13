# Grand Finale — The Final Judgment

O site entrega `index.html` e `finale.mjs`. O Worker do contador também atende `/finale-guests` e `/validate-finale`. Versões compatíveis do site e do Worker devem estar publicadas antes de abrir a avaliação.

## Configuração

- Configure `FINALE_BALLOT_KEY` como segredo do Worker com 32 bytes aleatórios codificados em Base64. Mantenha essa chave para poder ler os boletins históricos.
- A conta de serviço existente do Worker precisa ler `config/estado`, `perfis`, `admins` e `looks`, e ler/gravar em `finale_guest_private`. O acesso normal do contador continua válido.
- No ruleset ativo do Firestore, mantenha `finale_guest_private/{round}/ballots/{uid}` inacessível por SDK de cliente. Confira regras recursivas mais abrangentes, já que uma permissão coincidente prevalece sobre um `allow` negativo. Verifique também que apenas a Direção pode atualizar `config/estado` e publicar em `ranking_publico` ou `ranking_historico_publico`. O Worker usa a conta de serviço para os boletins e o token da própria Direção para as notas oficiais.
- Confirme as permissões com contas de teste antes da abertura. Este projeto não contém o ruleset completo da produção.

O Worker cria os registros de convidados sob demanda. O histórico dos jurados continua na estrutura existente. A participação mínima começa em um boletim completo. A Direção pode ajustá-la dentro do elenco elegível. Com zero boletins válidos, a média ponderada fica pendente e o pódio continua bloqueado.

A regra para os boletins, integrada ao bloco `match /databases/{database}/documents` do ruleset existente, pode usar este padrão:

```text
match /finale_guest_private/{document=**} {
  allow read, write: if false;
}
```

A coleção pode ser criada diretamente pelo Worker, com um documento cifrado por avaliador e rodada. Rascunhos salvos em paralelo por avaliadores diferentes usam documentos independentes.
