import { Body, Controller, Get, Put } from '@nestjs/common';
import { z } from 'zod';
import { PlatformId } from '../auth/platform-id.decorator';
import { type Policy, PolicyService } from './policy.service';

// Обидва поля обов'язкові: PUT замінює політику цілком, і повтор запиту нічого не змінює.
// int32 – розмір колонки. Чи не вище значення за стелю платформи, перевіряє база
const policySchema = z.strictObject({
  maxRolls: z.int32().min(1),
  maxAgeSeconds: z.int32().min(3600),
});

@Controller('policy')
export class PolicyController {
  constructor(private readonly policy: PolicyService) {}

  @Get()
  get(@PlatformId() platformId: string): Promise<Policy> {
    return this.policy.get(platformId);
  }

  @Put()
  set(
    @PlatformId() platformId: string,
    @Body({ schema: policySchema }) values: z.infer<typeof policySchema>,
  ): Promise<Policy> {
    return this.policy.set(platformId, values);
  }
}
