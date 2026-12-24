#!/usr/bin/env bash
# Convoyage Ultra — déploie le serveur OTP2 "à la demande" sur une instance Oracle Cloud "Always Free" (Ampere A1).
# À lancer PAR SSH sur l'instance elle-même, une fois qu'elle existe (Ubuntu 22.04/24.04 ARM64 recommandé).
# Contrairement à Cloud Run (min-instances 0), cette VM reste allumée en permanence : pas de redémarrage à froid.
# Usage : bash deployer-oracle-cloud.sh            (installer / mettre à jour le serveur)
#         bash deployer-oracle-cloud.sh supprimer  (arrêter et désinstaller le service, ne touche pas à la VM elle-même)
set -euo pipefail
SERVICE_NAME="convoyage-otp2"
INSTALL_DIR="/opt/convoyage-otp2"
JAVA_HEAP="-Xmx6g"
PORT=8080
GRAPH_URL="${GRAPH_URL:-https://github.com/at374/convoyage-app/releases/download/otp2-graphe/graph.obj}"
OTP_VERSION="${OTP_VERSION:-2.10.0}"
OTP_JAR_URL="https://repo1.maven.org/maven2/org/opentripplanner/otp/${OTP_VERSION}/otp-${OTP_VERSION}-shaded.jar"

if [[ "${1:-}" == "supprimer" ]]; then
  read -r -p "Arrêter et désinstaller le service $SERVICE_NAME ? Tapez OUI : " answer
  [[ "$answer" == "OUI" ]] || { echo "Annulé."; exit 0; }
  sudo systemctl stop "$SERVICE_NAME" 2>/dev/null || true
  sudo systemctl disable "$SERVICE_NAME" 2>/dev/null || true
  sudo rm -f "/etc/systemd/system/${SERVICE_NAME}.service"
  sudo systemctl daemon-reload
  sudo rm -rf "$INSTALL_DIR"
  echo "Service désinstallé. La VM elle-même n'a pas été touchée."
  exit 0
fi

echo "== Convoyage Ultra : installation du serveur OTP2 sur cette instance Oracle Cloud =="
ARCH="$(uname -m)"
echo "Architecture détectée : $ARCH"
if [[ "$ARCH" != "aarch64" && "$ARCH" != "arm64" ]]; then
  echo "Attention : cette instance n'est pas en ARM64 (Ampere A1). Le script devrait fonctionner quand même" >&2
  echo "(Java est portable), mais ce n'est pas le profil « Always Free » visé." >&2
fi

echo "-- Installation de Java (OpenJDK 21, build ARM64 natif si disponible) --"
if ! command -v java >/dev/null 2>&1; then
  sudo apt-get update -qq
  sudo apt-get install -y -qq openjdk-21-jre-headless curl
fi
java -version

echo "-- Préparation du dossier d'installation --"
sudo mkdir -p "$INSTALL_DIR"
sudo chown "$USER":"$USER" "$INSTALL_DIR"
cd "$INSTALL_DIR"

echo "-- Téléchargement du serveur OTP2 $OTP_VERSION (si absent ou différent) --"
if [[ ! -f "otp.jar" ]]; then
  curl -fL --retry 3 -o otp.jar "$OTP_JAR_URL"
fi

echo "-- Téléchargement du graphe (construit gratuitement par GitHub Actions) --"
curl -fL --retry 3 -o graph.obj.new "$GRAPH_URL"
[[ "$(stat -c %s graph.obj.new)" -gt 100000000 ]] || { echo "Graphe anormalement petit, abandon." >&2; rm -f graph.obj.new; exit 1; }
if curl -fsL -o graph.sha256 "$GRAPH_URL.sha256" 2>/dev/null; then
  echo "$(cut -d' ' -f1 graph.sha256)  graph.obj.new" | sha256sum -c -
fi
mv graph.obj.new graph.obj

echo "-- Écriture du service systemd (redémarre automatiquement, démarre au boot) --"
sudo tee "/etc/systemd/system/${SERVICE_NAME}.service" >/dev/null <<UNIT
[Unit]
Description=Convoyage Ultra - serveur OTP2 (Oracle Cloud Always Free)
After=network.target

[Service]
Type=simple
User=$USER
WorkingDirectory=$INSTALL_DIR
ExecStart=/usr/bin/java $JAVA_HEAP -jar $INSTALL_DIR/otp.jar --load --serve --port $PORT
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
UNIT

sudo systemctl daemon-reload
sudo systemctl enable "$SERVICE_NAME"
sudo systemctl restart "$SERVICE_NAME"

echo "-- Ouverture du port $PORT dans le pare-feu local (iptables/ufw selon l'image) --"
if command -v ufw >/dev/null 2>&1; then
  sudo ufw allow "$PORT"/tcp || true
fi
sudo iptables -C INPUT -p tcp --dport "$PORT" -j ACCEPT 2>/dev/null || \
  sudo iptables -I INPUT -p tcp --dport "$PORT" -j ACCEPT
command -v netfilter-persistent >/dev/null 2>&1 && sudo netfilter-persistent save 2>/dev/null || true

echo
echo "Service démarré. Vérification dans 90 s (le chargement du graphe de 541 Mo prend un moment la 1re fois)…"
sleep 90
if curl -fsS -m 60 -X POST -H 'content-type: application/json' -d '{"query":"{__typename}"}' "http://localhost:$PORT/otp/gtfs/v1" >/dev/null; then
  echo "OK : le serveur répond localement sur le port $PORT."
else
  echo "Le serveur ne répond pas encore. Vérifiez avec : sudo journalctl -u $SERVICE_NAME -f" >&2
fi
echo
echo "IMPORTANT — étape restante côté console Oracle Cloud (à faire une seule fois, par vous) :"
echo "  autoriser le port $PORT en entrée dans la « Security List » / « Network Security Group »"
echo "  du VCN de cette instance (Réseaux > VCN > Security Lists > Add Ingress Rule, TCP, port $PORT,"
echo "  source 0.0.0.0/0). Sans cette règle, Convoyage Ultra ne pourra pas joindre ce serveur depuis Internet."
echo
echo "Une fois cette règle ajoutée, donnez-moi l'adresse IP publique de l'instance : je mettrai à jour"
echo "window.CP_OTP_ENDPOINT vers http://<IP>:$PORT/otp/gtfs/v1 (ou https:// si vous ajoutez un reverse proxy)."
