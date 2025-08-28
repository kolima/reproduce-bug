#!/usr/bin/env node

/**
 * Fixed RPC Test - Handles rate limiting and connection issues
 */

const https = require("https");

// Multiple RPC endpoints to try
const RPC_ENDPOINTS = ["https://hyperliquid-mainnet.g.alchemy.com/v2/API_KEY"];

let currentRpcIndex = 0;
let requestCount = 0;

async function makeRpcCall(method, params, retries = 3) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    for (let rpcIndex = 0; rpcIndex < RPC_ENDPOINTS.length; rpcIndex++) {
      try {
        const rpcUrl =
          RPC_ENDPOINTS[(currentRpcIndex + rpcIndex) % RPC_ENDPOINTS.length];
        console.log(
          `    Trying RPC ${rpcIndex + 1}/${RPC_ENDPOINTS.length}: ${rpcUrl
            .split("/")
            .pop()}...`
        );

        const result = await makeRpcCallToEndpoint(rpcUrl, method, params);
        currentRpcIndex = (currentRpcIndex + rpcIndex) % RPC_ENDPOINTS.length; // Use successful endpoint next time

        // Add delay between successful requests to avoid rate limiting
        await new Promise((resolve) => setTimeout(resolve, 500));
        return result;
      } catch (error) {
        console.log(`    ❌ RPC ${rpcIndex + 1} failed: ${error.message}`);

        if (rpcIndex < RPC_ENDPOINTS.length - 1) {
          console.log(`    🔄 Trying next RPC endpoint...`);
        }
      }
    }

    if (attempt < retries) {
      console.log(
        `    ⏳ All RPCs failed, waiting before retry ${
          attempt + 1
        }/${retries}...`
      );
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt)); // Exponential backoff
    }
  }

  throw new Error(`All RPC endpoints failed after ${retries} attempts`);
}

async function makeRpcCallToEndpoint(rpcUrl, method, params) {
  return new Promise((resolve, reject) => {
    requestCount++;
    const data = JSON.stringify({
      jsonrpc: "2.0",
      method,
      params,
      id: requestCount,
    });

    const url = new URL(rpcUrl);
    const options = {
      hostname: url.hostname,
      port: url.port || 443,
      path: url.pathname + url.search,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": data.length,
        "User-Agent": "HypurrIndexer/1.0",
      },
    };

    const timeout = setTimeout(() => {
      reject(new Error("Request timeout (10s)"));
    }, 10000);

    const req = https.request(options, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => {
        clearTimeout(timeout);
        try {
          if (res.statusCode !== 200) {
            reject(
              new Error(`HTTP ${res.statusCode}: ${body.substring(0, 100)}`)
            );
            return;
          }

          if (!body || body.trim() === "") {
            reject(new Error("Empty response from RPC"));
            return;
          }

          const response = JSON.parse(body);

          if (!response) {
            reject(new Error("Null JSON response from RPC"));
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

          if (response.result === null) {
            reject(new Error("RPC returned null result"));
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

    req.on("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });

    req.on("timeout", () => {
      clearTimeout(timeout);
      reject(new Error("Request timeout"));
    });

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

async function testRpcConnection() {
  console.log("🔌 Testing RPC connections...\n");

  for (let i = 0; i < RPC_ENDPOINTS.length; i++) {
    const rpcUrl = RPC_ENDPOINTS[i];
    console.log(`Testing RPC ${i + 1}: ${rpcUrl}`);

    try {
      const result = await makeRpcCallToEndpoint(rpcUrl, "eth_chainId", []);
      const chainId = parseInt(result, 16);
      console.log(`  ✅ Connected! Chain ID: ${chainId}`);

      if (chainId === 999) {
        console.log(`  🎯 This is HyperEVM (chain ID 999) - correct network!`);
      } else {
        console.log(`  ⚠️  Unexpected chain ID (expected 999 for HyperEVM)`);
      }
    } catch (error) {
      console.log(`  ❌ Failed: ${error.message}`);
    }

    console.log("");
  }
}

async function testSpecificBlocks() {
  console.log("🎯 Testing specific blocks that caused Ponder errors...\n");

  const problemBlocks = [
    {
      name: "LIVE Fresh Error Block",
      hex: "0xbc1b16", // 12326822 - the block that JUST failed
      expectedLogHash:
        "0x06c4e79979d4f1e91e9682fce97e0be5725f1e08d71b36d459915c0a65baf6b5",
      expectedBlockHash:
        "0x0e2d2639a1984396f7746dd4548bf944beeb9e08890821d5e2434b6d120f97a8",
    },
    {
      name: "Original Error Block",
      hex: "0xbc0142", // 12325330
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

    try {
      console.log(`  📦 Getting block data...`);
      const block = await makeRpcCall("eth_getBlockByNumber", [
        testBlock.hex,
        true,
      ]);

      if (!block) {
        console.log("  ❌ Block not found");
        continue;
      }

      console.log(`  ✅ Block found: ${block.hash}`);
      console.log(`  📊 Transactions: ${block.transactions.length}`);

      console.log(`  📋 Getting logs...`);
      const logs = await makeRpcCall("eth_getLogs", [
        { blockHash: block.hash },
      ]);

      console.log(`  ✅ Logs found: ${logs.length}`);

      // Validate
      console.log(`  🔍 Validating consistency...`);
      validateLogsAndBlock(logs, block.transactions, block.hash);

      console.log(`  ✅ Validation passed - no inconsistency detected`);

      // Check if we have the expected problematic hashes
      const hasLogHash = block.transactions.some(
        (tx) => tx.hash === testBlock.expectedLogHash
      );
      const hasBlockHash = block.transactions.some(
        (tx) => tx.hash === testBlock.expectedBlockHash
      );

      if (hasLogHash && hasBlockHash) {
        console.log(
          `  🎯 Both expected transaction hashes found - this is the correct block version`
        );
      } else {
        console.log(
          `  ⚠️  Expected transaction hashes not found - different block version`
        );
        console.log(
          `       This could indicate the block has been reorganized since the error`
        );
      }
    } catch (error) {
      if (error.message.includes("Detected inconsistent RPC responses")) {
        console.log(`  🚨 RACE CONDITION CAUGHT!`);
        console.log(`  ❌ ${error.message}`);
      } else {
        console.log(`  ❌ Error: ${error.message}`);
      }
    }
  }
}

async function main() {
  console.log(
    "🔧 Fixed RPC Test - Handling Rate Limits and Connection Issues\n"
  );

  await testRpcConnection();
  await testSpecificBlocks();

  console.log("\n📊 SUMMARY:");
  console.log(
    "If this script works but your other scripts failed, it confirms"
  );
  console.log("the issue was rate limiting and poor error handling.");
  console.log("The solution is to use proper RPC endpoints with retry logic!");
}

if (require.main === module) {
  main().catch(console.error);
}
