import { type DynamicModule, Global, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Registry } from '@prometheus-io/client';
import {
  KeyProvisioningPort,
  KeyStoreHealth,
  SeedCipherPort,
  SigningPort,
} from '../ports';
import { KeyStoreUnavailableFilter } from './key-store-unavailable.filter';
import { VaultClient } from './vault-client';
import { type VaultService, vaultConfigFromEnv } from './vault-config';
import { VaultKeyStore } from './vault-key-store';

/** Кому які порти – так само, як у політиках Vault (10 §8) */
const PORTS = {
  'core-api': [SigningPort, SeedCipherPort, KeyStoreHealth],
  'onboarding-service': [SigningPort, KeyProvisioningPort, KeyStoreHealth],
} satisfies Record<VaultService, unknown[]>;

/**
 * Сховище ключів для сервісу: VaultModule.forRoot('core-api') в AppModule.
 * Registry для метрик дає MetricsModule.
 *
 * Назовні – лише порти. Порт, на який у сервісу немає прав, він не зможе навіть попросити
 * в DI: помилка буде на старті, а не 403 від Vault посеред запиту
 */
@Global()
@Module({})
export class VaultModule {
  static forRoot(service: VaultService): DynamicModule {
    const ports = PORTS[service];
    return {
      module: VaultModule,
      providers: [
        {
          provide: VaultClient,
          inject: [Registry],
          useFactory: async (registry: Registry) => {
            const client = new VaultClient(
              vaultConfigFromEnv(service),
              registry,
            );
            await client.connect();
            return client;
          },
        },
        {
          provide: VaultKeyStore,
          inject: [VaultClient],
          useFactory: (client: VaultClient) => new VaultKeyStore(client),
        },
        ...ports.map((port) => ({ provide: port, useExisting: VaultKeyStore })),
        { provide: APP_FILTER, useClass: KeyStoreUnavailableFilter },
      ],
      exports: ports,
    };
  }
}
