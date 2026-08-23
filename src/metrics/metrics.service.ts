import { Injectable } from '@nestjs/common';
import { collectDefaultMetrics, Counter, Registry } from 'prom-client';

type HttpMetricLabel = 'method' | 'route' | 'status_code';

@Injectable()
export class MetricsService {
  private readonly registry = new Registry();
  private readonly httpRequests = new Counter<HttpMetricLabel>({
    name: 'payment_orchestration_http_requests_total',
    help: 'Completed HTTP requests by method, matched route, and status code.',
    labelNames: ['method', 'route', 'status_code'],
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({ prefix: 'payment_orchestration_', register: this.registry });
  }

  recordHttpRequest(method: string, route: string, statusCode: number): void {
    this.httpRequests.inc({ method, route, status_code: String(statusCode) });
  }

  render(): Promise<string> {
    return this.registry.metrics();
  }

  get contentType(): string {
    return this.registry.contentType;
  }
}
