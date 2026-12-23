# onboarding-service: створення ключів платформ і їх сертифікація (10 §8).
# Seed'ів не бачить і ключами платформ не підписує
path "transit/keys/platform_*" {
  capabilities = ["create", "update", "read"]
}

path "transit/sign/root_signing_key" {
  capabilities = ["update"]
}
