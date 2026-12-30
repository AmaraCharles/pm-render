const cron = require("node-cron");
const UsersDatabase = require("../models/UsersDatabase");

const toNumber = (field) => ({ $convert: { input: field, to: "double", onNull: 0 } });

// Updates one trade only if it still has the expected status
function updateTrade(userId, tradeId, fromStatus, changes, userChanges = {}) {
  return UsersDatabase.updateOne(
    { _id: userId, planHistory: { $elemMatch: { _id: tradeId, status: fromStatus } } },
    [
      {
        $set: {
          ...userChanges,
          planHistory: {
            $map: {
              input: "$planHistory",
              as: "t",
              in: {
                $cond: [
                  { $eq: ["$$t._id", { $literal: tradeId }] },
                  { $mergeObjects: ["$$t", { $literal: changes }] },
                  "$$t",
                ],
              },
            },
          },
        },
      },
    ]
  );
}

cron.schedule("* * * * *", async () => {
  try {
    const users = await UsersDatabase.find(
      { "planHistory.status": { $in: ["PENDING", "ACTIVE"] } },
      { planHistory: 1 }
    ).lean();

    for (const user of users) {
      for (const trade of user.planHistory) {
        const elapsed = (Date.now() - new Date(trade.startTime)) / 60000;

        if (trade.status === "PENDING" && elapsed >= 1) {
          await updateTrade(user._id, trade._id, "PENDING", { status: "ACTIVE" });
        }

        if (trade.status === "ACTIVE" && elapsed >= trade.duration) {
          const stake = Number(trade.tradeAmount);
          if (!Number.isFinite(stake) || stake <= 0) continue;
          const gain = stake * 0.1; // placeholder result

          // Status, balance and profit change together, once
          await updateTrade(
            user._id,
            trade._id,
            "ACTIVE",
            { status: "COMPLETED", profit: gain },
            {
              balance: { $add: [toNumber("$balance"), stake + gain] },
              profit: { $add: [toNumber("$profit"), gain] },
            }
          );
        }
      }
    }
  } catch (err) {
    console.error("Cron job error:", err);
  }
});