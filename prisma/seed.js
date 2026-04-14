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
  console.log('seeded: qf_dev_free, qf_dev_pro')
}

main().finally(() => prisma.$disconnect())
