import { Module } from '@nestjs/common';
import { ClientReportsController } from './client-reports.controller.js';

@Module({ controllers: [ClientReportsController] })
export class ClientReportsModule {}
