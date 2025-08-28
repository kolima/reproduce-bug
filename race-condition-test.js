#!/usr/bin/env node

/**
 * Race Condition Test - Attempts to catch RPC inconsistencies in real-time
 * Based on the live error at block 12325755
 */

const https = require("https");

const RPC_URL = "https://hyperliquid-mainnet.g.alchemy.com/v2/API_KEY";
const TARGET_BLOCK = "0xbbfcca"; // 12325706 in hex (the block number we just tested)

async function makeRpcCall(method, params) {
  return new Promise((resolve, reject) => {
    const startTime = Date.now();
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
        const duration = Date.now() - startTime;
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

          resolve({ result: response.result, duration, timestamp: Date.now() });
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

async function rapidFireTest(iterations = 50) {
  console.log(
    `🔥 Running rapid-fire test with ${iterations} iterations to catch race conditions...\n`
  );

  let successCount = 0;
  let errorCount = 0;

  for (let i = 1; i <= iterations; i++) {
    try {
      console.log(`\r🔄 Test ${i}/${iterations}...`, { end: "" });

      // Make calls as close together as possible (like Ponder does)
      const blockPromise = makeRpcCall("eth_getBlockByNumber", [
        TARGET_BLOCK,
        true,
      ]);

      // Small delay to simulate network timing
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 10));

      const blockData = await blockPromise;
      const logsPromise = makeRpcCall("eth_getLogs", [
        { blockHash: blockData.result.hash },
      ]);

      const block = blockData.result;
      const logsData = await logsPromise;
      const logs = logsData.result;

      // Validate like Ponder does
      validateLogsAndBlock(logs, block.transactions, block.hash);

      successCount++;

      // Show timing info for interesting cases
      if (Math.abs(blockData.duration - logsData.duration) > 50) {
        console.log(`\n⏱️  Timing difference detected:`);
        console.log(
          `   Block call: ${blockData.duration}ms at ${new Date(
            blockData.timestamp
          ).toISOString()}`
        );
        console.log(
          `   Logs call:  ${logsData.duration}ms at ${new Date(
            logsData.timestamp
          ).toISOString()}`
        );
      }
    } catch (error) {
      if (error.message.includes("Detected inconsistent RPC responses")) {
        errorCount++;
        console.log(`\n\n🚨 RACE CONDITION CAUGHT! Test ${i}`);
        console.log(`❌ ${error.message}`);
        console.log(
          `Success rate so far: ${successCount}/${i} (${(
            (successCount / i) *
            100
          ).toFixed(1)}%)`
        );

        // Don't stop - keep testing to see how frequent this is
        console.log("Continuing tests...\n");
      } else {
        console.log(`\n❌ Network error on test ${i}: ${error.message}`);
      }
    }

    // Brief pause between tests
    await new Promise((resolve) =>
      setTimeout(resolve, 100 + Math.random() * 200)
    );
  }

  console.log(`\n\n📊 Final Results:`);
  console.log(
    `✅ Successful validations: ${successCount}/${iterations} (${(
      (successCount / iterations) *
      100
    ).toFixed(1)}%)`
  );
  console.log(
    `🚨 Race conditions caught: ${errorCount}/${iterations} (${(
      (errorCount / iterations) *
      100
    ).toFixed(1)}%)`
  );

  if (errorCount > 0) {
    console.log(`\n🎯 Race conditions ARE occurring! This confirms the issue.`);
    console.log(
      `Rate: ~${((errorCount / iterations) * 100).toFixed(
        1
      )}% of RPC call pairs are inconsistent`
    );
  } else {
    console.log(`\n💡 No race conditions detected in this run.`);
    console.log(`This could mean:`);
    console.log(`1. The RPC provider has improved consistency`);
    console.log(`2. This block has stabilized`);
    console.log(`3. Need to test during higher network activity`);
  }
}

async function testCurrentBlock() {
  console.log("🔍 Testing most recent blocks for live race conditions...\n");

  try {
    // Get the latest block number
    const latestResponse = await makeRpcCall("eth_blockNumber", []);
    const latestBlockNumber = parseInt(latestResponse.result, 16);

    console.log(`Latest block: ${latestBlockNumber}`);

    // Test the last few blocks
    const blocksToTest = 3;
    for (let i = 0; i < blocksToTest; i++) {
      const blockNumber = latestBlockNumber - i;
      const blockHex = "0x" + blockNumber.toString(16);

      console.log(`\nTesting block ${blockNumber} (${blockHex})...`);

      try {
        const block = await makeRpcCall("eth_getBlockByNumber", [
          blockHex,
          true,
        ]);
        const logs = await makeRpcCall("eth_getLogs", [
          { blockHash: block.result.hash },
        ]);

        validateLogsAndBlock(
          logs.result,
          block.result.transactions,
          block.result.hash
        );
        console.log(`✅ Block ${blockNumber}: Consistent`);
      } catch (validationError) {
        console.log(`🚨 Block ${blockNumber}: RACE CONDITION DETECTED!`);
        console.log(`❌ ${validationError.message}`);
        return blockHex; // Return the problematic block for further testing
      }
    }

    console.log(
      `\nAll recent blocks are consistent. Testing historical problem block...`
    );
    return TARGET_BLOCK;
  } catch (error) {
    console.error(`❌ Error testing current blocks: ${error.message}`);
    return TARGET_BLOCK;
  }
}

async function main() {
  console.log("🏁 Race Condition Detection Tool");
  console.log(
    "Attempting to reproduce Ponder RPC inconsistencies in real-time\n"
  );

  // First test current blocks for live issues
  const targetBlock = await testCurrentBlock();

  console.log(
    `\n🎯 Running intensive test on block ${parseInt(targetBlock, 16)}...`
  );

  // Then run intensive testing
  await rapidFireTest(30);

  console.log(`\n💡 To increase chances of catching race conditions:`);
  console.log(`1. Run this during high network activity periods`);
  console.log(`2. Test blocks that are still being finalized`);
  console.log(`3. Use multiple RPC endpoints simultaneously`);
}

if (require.main === module) {
  main().catch(console.error);
}
