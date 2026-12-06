set -e
cd ~/drupal-test
mkdir -p certs
if [ ! -f certs/hub.crt ]; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 30 -keyout certs/hub.key -out certs/hub.crt \
    -subj "/CN=pb.drupaltutorials.de" -addext "subjectAltName=DNS:pb.drupaltutorials.de" 2>&1 | tail -1
fi
docker compose build drupal 2>&1 | tail -15
