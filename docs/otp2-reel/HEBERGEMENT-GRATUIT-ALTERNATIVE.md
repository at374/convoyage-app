# Alternative gratuite à Cloud Run pour l'hébergement OTP2

24/12/2026 — demande de Laurent : *« chercher une solution gratuite autre que Cloud Run qui sera payant dans 1
mois pour que des dizaines de convoyeurs puissent se connecter et utiliser facilement convoyage ultra »*.

## Où on en est aujourd'hui

- `window.CP_OTP_ENDPOINT` pointe vers `https://convoyage-otp2-glqa2uqrtq-od.a.run.app/otp/gtfs/v1`, déployé par
  `scripts/otp-reel/deployer-cloud-run.sh` : Cloud Run, `--cpu 2 --memory 8Gi --min-instances 0 --max-instances 1
  --concurrency 20 --timeout 60 --set-env-vars JAVA_TOOL_OPTIONS=-Xmx6g`.
- Le graphe OTP2 lui-même est construit **gratuitement** via GitHub Actions (`.github/workflows/otp2-graphe-reel.yml`,
  minutes CI d'un dépôt public) — seul le **service** (la partie qui répond aux requêtes des convoyeurs) coûte.
- Mesures réelles consignées dans `rapport-otp2-reel.json` / `RAPPORT-OTP2-REEL.md` : graphe de **541 Mo**
  (`graphBytes: 567406199`), et **le plus petit tas Java qui charge et sert ce graphe de façon fiable est `-Xmx6g`**
  (3g et 4g testés et ont échoué).
- `min-instances 0` signifie qu'un convoyeur qui se connecte après une période d'inactivité déclenche un
  redémarrage à froid : il faut recharger 6 à 8 Go de tas Java depuis zéro avant de pouvoir répondre — c'est
  vraisemblablement la cause des lenteurs déjà documentées dans l'historique de bugs de `sncf-fallback.js`
  (« délai fournisseur dépassé (35 s) »).

## Alternative recommandée : Oracle Cloud Infrastructure, offre « Always Free », instance Ampere A1

- **Gratuite en permanence**, pas un essai à durée limitée (contrairement à Cloud Run, qui redevient payant dans
  1 mois selon vous).
- Taille actuelle de l'offre (réduite en juin 2026) : **2 OCPU / 12 Go de RAM** — confortable face au besoin
  mesuré ci-dessus (tas Java de 6 Go + marge pour l'OS/la JVM elle-même).
- Avantage décisif sur Cloud Run pour votre cas d'usage (« des dizaines de convoyeurs doivent se connecter
  facilement ») : une VM **toujours allumée**, donc **aucun redémarrage à froid** — contrairement à
  `min-instances 0` sur Cloud Run, qui recharge le graphe à chaque réveil après une période creuse.

### Points de vigilance avant de vous lancer (recherche web, pas une garantie)

1. **Carte bancaire exigée à l'inscription** pour une pré-autorisation remboursable d'environ 1 $, sans
   prélèvement récurrent tant que vous restez dans les limites « Always Free ».
2. **« Out of host capacity »** est une erreur fréquemment rapportée à la création d'une instance A1 dans
   certaines régions — généralement contournable en réessayant ou en changant de région/zone de disponibilité.

## 24/12/2026 (suite) — script de déploiement prêt

Le script est prêt : `scripts/otp-reel/deployer-oracle-cloud.sh`. Il installe Java, télécharge le graphe
depuis la release GitHub existante, écrit un service systemd (redémarrage auto, démarrage au boot) avec
`-Xmx6g`, et ouvre le port localement. Conformément à la règle « je ne crée jamais de compte tiers à votre
place », **la création du compte et de l'instance restent à faire par vous** — je ne peux pas m'y connecter
pour vous. Étapes, dans l'ordre :

1. **Créer le compte** sur https://signup.oraclecloud.com (carte bancaire demandée pour une pré-autorisation
   ~1 $, non débitée tant que vous restez « Always Free »).
2. **Créer l'instance** : Menu ☰ → Compute → Instances → *Create instance*.
   - Image : **Ubuntu 22.04 (ou 24.04) Minimal — Arm**.
   - Forme (« Shape ») : *Change shape* → Ampere → **VM.Standard.A1.Flex**, 2 OCPU / 12 Go RAM.
   - Clé SSH : laissez Oracle en générer une et **téléchargez-la** (c'est votre seul moyen de vous connecter
     ensuite ; gardez-la, ne me l'envoyez jamais).
   - Si *« Out of host capacity »* apparaît : réessayez (parfois il faut plusieurs tentatives) ou changez de
     zone de disponibilité (« Availability Domain ») dans la même région.
3. **Ouvrir le port 8080** : Menu ☰ → Networking → Virtual Cloud Networks → (votre VCN) → Security Lists →
   *Default Security List* → *Add Ingress Rules* : Source CIDR `0.0.0.0/0`, protocole TCP, port de
   destination `8080`.
4. **Se connecter en SSH** depuis votre machine avec la clé téléchargée, puis copier-coller et lancer le
   script :
   ```
   curl -fsSL https://raw.githubusercontent.com/at374/convoyage-app/main/scripts/otp-reel/deployer-oracle-cloud.sh -o deployer.sh
   bash deployer.sh
   ```
5. **Me transmettre l'adresse IP publique** de l'instance (visible sur la page de l'instance dans la
   console) : je mets à jour `window.CP_OTP_ENDPOINT` vers `http://<IP>:8080/otp/gtfs/v1` et je teste depuis
   l'application avant de couper Cloud Run.

Tant que l'instance Oracle n'est pas validée en service, Cloud Run reste la source active : aucune coupure
de service pour les convoyeurs pendant la transition.
