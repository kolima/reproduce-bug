#!/usr/bin/env node

/**
 * Complete Ponder RPC Inconsistency Error Reproduction Script
 * This simulates the exact validation logic that causes the error
 */

const https = require("https");

const RPC_URL = "https://hyperliquid-mainnet.g.alchemy.com/v2/API_KEY";

async function makeRpcCall(method, params) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify({
      jsonrpc: "2.0",
      method,
      params,
      id: 1,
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

// This is the exact validation function from Ponder that causes the error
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
      // This is the exact error message from Ponder
      throw new Error(
        `Detected inconsistent RPC responses. 'log.transactionHash' ${log.transactionHash} does not match 'transaction.hash' ${transaction.hash} for block ${blockHash}`
      );
    }
  }

  return true;
}

async function testBlock(blockRef, description) {
  console.log(`\n=== ${description} ===`);

  try {
    // Step 1: Get block data (like Ponder does)
    console.log("📦 Fetching block data...");
    const block = await makeRpcCall("eth_getBlockByNumber", [blockRef, true]);

    if (!block) {
      console.log("❌ Block not found");
      return false;
    }

    console.log(`Block Number: ${parseInt(block.number, 16)}`);
    console.log(`Block Hash: ${block.hash}`);
    console.log(`Transactions: ${block.transactions.length}`);

    // Step 2: Get logs for the block hash (separate RPC call like Ponder)
    console.log("📋 Fetching logs for block hash...");
    const logs = await makeRpcCall("eth_getLogs", [{ blockHash: block.hash }]);

    console.log(`Total Logs: ${logs.length}`);

    // Step 3: Run Ponder's exact validation
    console.log("🔍 Running Ponder validation...");

    try {
      validateLogsAndBlock(logs, block.transactions, block.hash);
      console.log("✅ Validation passed - no inconsistency detected");
      return false;
    } catch (validationError) {
      console.log("\n🚨 VALIDATION ERROR REPRODUCED!");
      console.log(`❌ ${validationError.message}`);

      // Show detailed analysis
      const errorParts = validationError.message.match(
        /'log\.transactionHash' (0x[a-fA-F0-9]+) does not match 'transaction\.hash' (0x[a-fA-F0-9]+) for block (0x[a-fA-F0-9]+)/
      );

      if (errorParts) {
        const [, logTxHash, blockTxHash, errorBlockHash] = errorParts;

        console.log("\n📊 Error Analysis:");
        console.log(`Log Transaction Hash: ${logTxHash}`);
        console.log(`Block Transaction Hash: ${blockTxHash}`);
        console.log(`Block Hash: ${errorBlockHash}`);

        // Find which log caused the issue
        const problematicLog = logs.find(
          (log) => log.transactionHash === logTxHash
        );
        if (problematicLog) {
          const txIndex = parseInt(problematicLog.transactionIndex, 16);
          console.log(`Transaction Index: ${txIndex}`);
          console.log(
            `Expected Transaction Hash: ${block.transactions[txIndex]?.hash}`
          );
          console.log(
            `Actual Log Transaction Hash: ${problematicLog.transactionHash}`
          );
        }
      }

      return true;
    }
  } catch (error) {
    console.error(`❌ Error with ${description}:`, error.message);
    return false;
  }
}

async function simulateRaceConditions() {
  console.log("\n=== Race Condition Simulation ===");
  console.log(
    "Making rapid sequential calls to catch RPC inconsistencies...\n"
  );

  const blockNumbers = [
    "0xbc0142", // 12325330 - the problematic block
    "0xbc0141", // 12325329 - block before
    "0xbc0143", // 12325331 - block after
  ];

  for (const blockNumber of blockNumbers) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      console.log(`Attempt ${attempt} for block ${parseInt(blockNumber, 16)}`);

      const errorReproduced = await testBlock(
        blockNumber,
        `Block ${parseInt(blockNumber, 16)} - Attempt ${attempt}`
      );

      if (errorReproduced) {
        console.log("\n🎯 Successfully reproduced the error!");
        return true;
      }

      // Small delay between attempts
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  return false;
}

async function main() {
  console.log("🔍 Ponder RPC Inconsistency Error Reproduction Tool");
  console.log("This simulates the exact validation that causes the error\n");

  // Test the specific problematic blocks
  const testCases = [
    {
      block: "0xbc0142",
      description: "Block 12325330 (Original Error Block)",
    },
    {
      block: "0xbc119b",
      description: "Block 12325275 (Alternative Block Hash)",
    },
    {
      block: "0xbc0141",
      description: "Block 12325329 (Block Before)",
    },
    {
      block: "0xbc0143",
      description: "Block 12325331 (Block After)",
    },
  ];

  let errorFound = false;

  for (const testCase of testCases) {
    const reproduced = await testBlock(testCase.block, testCase.description);
    if (reproduced) {
      errorFound = true;
      break;
    }
  }

  if (!errorFound) {
    console.log(
      "\n⏰ No error found in direct tests. Trying race conditions..."
    );
    errorFound = await simulateRaceConditions();
  }

  if (!errorFound) {
    console.log("\n📝 Error not reproduced in this run. This could mean:");
    console.log("1. The RPC provider is currently consistent");
    console.log("2. The chain has stabilized since the original error");
    console.log("3. The error requires specific timing conditions");
    console.log("\n💡 To reproduce reliably:");
    console.log("1. Run your Ponder indexer starting from block 12325300");
    console.log("2. The error should occur around block 12325330");
    console.log("3. If not, try during high network activity periods");
  } else {
    console.log("\n🎉 Error successfully reproduced!");
  }

  console.log("\n⚠️  To fix this in production:");
  console.log("1. Add retry logic in Ponder configuration");
  console.log("2. Use multiple RPC endpoints for redundancy");
  console.log("3. Consider using a more reliable RPC provider");
  console.log("4. Add block finalization delays");
}

if (require.main === module) {
  main().catch(console.error);
}
