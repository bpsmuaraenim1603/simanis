import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import dayjs = require('dayjs');
import utc = require('dayjs/plugin/utc');
import timezone = require('dayjs/plugin/timezone');
import { PrismaService } from '../../../../prisma/prisma.service';
import { queuePhotos } from '../activity-photos';
import { SubSurveyStatus } from '@prisma/client';

dayjs.extend(utc);
dayjs.extend(timezone);

@Injectable()
export class SubSurveyStatusJob {
  private readonly logger = new Logger(SubSurveyStatusJob.name);

  constructor(private readonly prisma: PrismaService) {}

  @Cron('10 0 * * *', { timeZone: 'Asia/Jakarta' })
  async autoFinishSubSurvey() {
    const now = dayjs().tz('Asia/Jakarta');
    const startOfToday = now.startOf('day');

    const res = await this.prisma.$transaction(
      async (tx) => {
        const changed = await tx.subSurveyActivity.updateManyAndReturn({
          where: {
            endDate: { lt: startOfToday.toDate() },
            status: { not: SubSurveyStatus.SELESAI },
          },
          data: { status: SubSurveyStatus.SELESAI },
          select: { id: true },
        });
        for (const row of changed)
          await queuePhotos(tx, row.id, 'SELESAI', 'BERJALAN');
        return { count: changed.length };
      },
      { timeout: 60000 },
    );

    this.logger.log(`Auto-finish updated=${res.count}`);
  }
}
