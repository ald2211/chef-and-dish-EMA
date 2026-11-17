import type { NewWorker, Worker, WorkerPage } from '../domain/worker.js';

export interface WorkerRepository {
  create(worker: NewWorker): Promise<Worker>;
  find(id: string): Promise<Worker | null>;
  list(limit: number, after?: string): Promise<WorkerPage>;
}
