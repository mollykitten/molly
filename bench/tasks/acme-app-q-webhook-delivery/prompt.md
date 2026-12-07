I'm writing docs for people who receive our outbound webhooks. Looking at how Acme CRM delivers them (the notifications module, the webhook transport), I need these facts straight from the code:

1. Which receiver responses are treated as temporary failures and retried, and which are final?
2. How many delivery attempts are made at most, and what is the delay in seconds between them?
3. How long does a delivery request wait for the receiver before giving up?
4. How is each request signed: which header, which algorithm, and exactly which string goes into the signature?

Answer briefly from the code. This is a question only, please don't change any files.
