'use strict'

const prisma = require('../src/prisma')

async function main () {
  await prisma.apiKey.upsert({
    where: { key: 'qf_dev_free' },
    update: {},
    create: {
      key: 'qf_dev_free',
      name: 'dev-free',
      tpmLimit: 10_000,
      priority: 10,
      priorityQueue: false
    }
  })
  await prisma.apiKey.upsert({
    where: { key: 'qf_dev_pro' },
    update: {},
    create: {
      key: 'qf_dev_pro',
      name: 'dev-pro',
      tpmLimit: 100_000,
      priority: 1,
      priorityQueue: true
    }
  })
  await prisma.apiKey.upsert({
    where: { key: 'qf_dev_queued' },
    update: { tpmLimit: 1_500, priority: 5, priorityQueue: true },
    create: {
      key: 'qf_dev_queued',
      name: 'dev-queued',
      tpmLimit: 1_500,
      priority: 5,
      priorityQueue: true
    }
  })
  console.log('seeded: qf_dev_free, qf_dev_pro, qf_dev_queued')
}

main().finally(() => prisma.$disconnect())
