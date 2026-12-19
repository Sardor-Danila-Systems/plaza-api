import { Module } from '@nestjs/common';
import { UysotController } from './uysot.controller.js';
import { UysotService } from './uysot.service.js';

@Module({
  controllers: [UysotController],
  providers: [UysotService],
  exports: [UysotService],
})
export class UysotModule {}
