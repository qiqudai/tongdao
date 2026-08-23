import { Injectable, ServiceUnavailableException } from '@nestjs/common';

@Injectable()
export class ExecutionGateService {
  unavailable(code: string, message: string): never {
    throw new ServiceUnavailableException({ code, message });
  }
}
