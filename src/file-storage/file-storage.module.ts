import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClockService } from '../time/clock.service.js';
import { TimeModule } from '../time/time.module.js';
import { CloudinaryFileStorage } from './cloudinary-file-storage.js';
import { FILE_STORAGE } from './file-storage.constants.js';

@Module({
  imports: [TimeModule],
  providers: [
    {
      provide: FILE_STORAGE,
      inject: [ConfigService, ClockService],
      useFactory: (config: ConfigService, clock: ClockService) =>
        new CloudinaryFileStorage({
          cloudName: config.getOrThrow<string>('CLOUDINARY_CLOUD_NAME'),
          apiKey: config.getOrThrow<string>('CLOUDINARY_API_KEY'),
          apiSecret: config.getOrThrow<string>('CLOUDINARY_API_SECRET'),
          folder: config.getOrThrow<string>('CLOUDINARY_FOLDER'),
          now: () => Math.floor(clock.now().getTime() / 1000),
        }),
    },
  ],
  exports: [FILE_STORAGE],
})
export class FileStorageModule {}
