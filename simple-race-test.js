#!/usr/bin/env node

/**
 * Simple Race Condition Test
 * Focused on the specific blocks that caused issues
 */

const https = require("https");

const RPC_URL = "https://hyperliquid-mainnet.g.alchemy.com/v2/API_KEY";

async function makeRpcCall(method, params) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify({
      jsonrpc: "2.0",
      method,
      params,
      id: Math.random(),
    });

    const url = new URL(RPC_URL);
    const options = {
      hostname: url.hostname,
      port: url.port || 443,
      path: url.pathname + url.search,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": data.length,
      },
    };

    const req = https.request(options, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => {
        try {
          if (!body || body.trim() === "") {
            reject(new Error("Empty response from RPC"));
            return;
          }

          const response = JSON.parse(body);

          if (!response) {
            reject(new Error("Null response from RPC"));
            return;
          }

          if (response.error) {
            reject(
              new Error(
                `RPC Error: ${
                  response.error.message || JSON.stringify(response.error)
                }`
              )
            );
            return;
          }

          resolve(response.result);
        } catch (err) {
          reject(
            new Error(
              `Failed to parse RPC response: ${
                err.message
              }. Body: ${body.substring(0, 200)}`
            )
          );
        }
      });
    });

    req.on("error", reject);
    req.write(data);
    req.end();
  });
}

function validateLogsAndBlock(logs, transactions, blockHash) {
  for (const log of logs) {
    const transactionIndex = parseInt(log.transactionIndex, 16);
    const transaction = transactions[transactionIndex];

    if (!transaction) {
      throw new Error(
        `Transaction at index ${transactionIndex} not found in block ${blockHash}`
      );
    }

    if (log.transactionHash !== transaction.hash) {
      throw new Error(
        `Detected inconsistent RPC responses. 'log.transactionHash' ${log.transactionHash} does not match 'transaction.hash' ${transaction.hash} for block ${blockHash}`
      );
    }
  }
  return true;
}

async function testSpecificBlocks() {
  console.log("🎯 Testing the specific blocks that caused Ponder errors...\n");

  const problemBlocks = [
    {
      name: "Current Live Error Block",
      hex: "0xbbfcca", // 12325706 - the block we just analyzed
      expectedLogHash:
        "0xf119a68bfcb77a62c61ca49b73c8592aa50bd1ba219d4fb6691ee460c77e5a92",
      expectedBlockHash:
        "0x7f38dd5c7df2e1fb5e121d6fe1cea6987bd97bcb25cfa11662489ba029954247",
    },
    {
      name: "Original Error Block",
      hex: "0xbc0142", // 12325330 - original error
      expectedLogHash:
        "0xfc4d6cee5debf9185214005bcc53924c0b4ffc1760e72782ca5b6ca8e951ed6f",
      expectedBlockHash:
        "0x572e81b8da187869d8a52a25c104b01f13a7fc1095b8271ed6a691d07aeb426a",
    },
  ];

  for (const testBlock of problemBlocks) {
    console.log(
      `\n=== Testing ${testBlock.name} (${parseInt(testBlock.hex, 16)}) ===`
    );

    let raceConditions = 0;
    let totalTests = 10;

    for (let i = 1; i <= totalTests; i++) {
      try {
        console.log(`Test ${i}/${totalTests}...`);

        // Get block and logs in quick succession (like Ponder)
        const block = await makeRpcCall("eth_getBlockByNumber", [
          testBlock.hex,
          true,
        ]);

        if (!block) {
          console.log("❌ Block not found");
          continue;
        }

        const logs = await makeRpcCall("eth_getLogs", [
          { blockHash: block.hash },
        ]);

        // Validate
        validateLogsAndBlock(logs, block.transactions, block.hash);

        // Check if we have the expected problematic hashes
        const hasLogHash = block.transactions.some(
          (tx) => tx.hash === testBlock.expectedLogHash
        );
        const hasBlockHash = block.transactions.some(
          (tx) => tx.hash === testBlock.expectedBlockHash
        );

        if (hasLogHash && hasBlockHash) {
          console.log(`✅ Both hashes present - consistent response`);
        } else {
          console.log(
            `⚠️  Expected hashes not found - different block version`
          );
        }
      } catch (error) {
        if (error.message.includes("Detected inconsistent RPC responses")) {
          raceConditions++;
          console.log(`🚨 RACE CONDITION CAUGHT!`);
          console.log(`❌ ${error.message.substring(0, 100)}...`);
        } else {
          console.log(`❌ Other error: ${error.message}`);
        }
      }

      // Small delay
      await new Promise((resolve) => setTimeout(resolve, 200));
    }

    console.log(`\n📊 Results for ${testBlock.name}:`);
    console.log(
      `🚨 Race conditions: ${raceConditions}/${totalTests} (${(
        (raceConditions / totalTests) *
        100
      ).toFixed(1)}%)`
    );
  }
}

async function main() {
  console.log("🔍 Simple Race Condition Test for Ponder RPC Issues\n");

  await testSpecificBlocks();
}

if (require.main === module) {
  main().catch(console.error);
}
