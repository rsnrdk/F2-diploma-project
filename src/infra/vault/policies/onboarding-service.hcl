# onboarding-service: створення ключів платформ і їх сертифікація (10 §8).
# Seed'ів не бачить і ключами платформ не підписує.
#
# "+" – рівно один відрізок шляху. З "platform_*" дозвіл діяв би й на platform_X/rotate,
# /config та /import. Тип – єдиний дозволений параметр: з exportable=true буде 403
path "transit/keys/+" {
  capabilities       = ["create", "update", "read"]
  allowed_parameters = {
    "type" = ["ed25519"]
  }
}

path "transit/sign/root_signing_key" {
  capabilities = ["update"]
}
