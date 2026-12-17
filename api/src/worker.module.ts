import { Module } from '@nestjs/common';
import { CoreModule } from './core.module.js';
import { observeModule } from './observe.js';

@Module({ imports: [observeModule('worker'), CoreModule] })
export class WorkerModule {}
