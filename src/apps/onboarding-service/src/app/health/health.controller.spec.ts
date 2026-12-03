import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module';

// Піднімаємо справжній HTTP-сервер на вільному порту й робимо реальні запити:
// так перевіряються і маршрути (без префікса), і заголовки, і формат відповіді.
describe('Health endpoints', () => {
  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.listen(0); // 0 = ОС сама вибере вільний порт
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app.close();
  });

  it.each(['/health/live', '/health/ready'])(
    'GET %s -> 200, status ok, no cache',
    async (path) => {
      const response = await fetch(baseUrl + path);

      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toContain('no-store');
      expect(response.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
      await expect(response.json()).resolves.toMatchObject({ status: 'ok' });
    },
  );
});
