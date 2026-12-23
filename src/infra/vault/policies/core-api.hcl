# core-api: generate, roll, reveal, реєстрація конфігурацій (10 §8).
# Доступу до root-ключа немає: зламаний API не видасть сертифікат фальшивому ключу
path "transit/sign/platform_*" {
  capabilities = ["update"]
}

path "transit/encrypt/seed_encryption_key" {
  capabilities = ["update"]
}

path "transit/decrypt/seed_encryption_key" {
  capabilities = ["update"]
}

path "transit/keys/platform_*" {
  capabilities = ["read"]
}
