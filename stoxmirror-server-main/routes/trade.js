const express = require("express");
const router = express.Router();
const { v4: uuidv4 } = require("uuid");
const UsersDatabase = require("../models/UsersDatabase");
const requireAdmin = require("../middleware/requireAdmin"); // import it as your profit/adjust file does

const toNumber = (field) => ({ $convert: { input: field, to: "double", onNull: 0 } });

// 📌 Create new trade
router.post("/:_id/userdeposit", async (req, res) => {
  const { _id } = req.params;
  const { currency, type, duration, tradeAmount, takeProfit, stopLoss } = req.body;

  const stake = Number(tradeAmount);
  if (!Number.isFinite(stake) || stake <= 0) {
    return res.status(400).json({ success: false, message: "Invalid trade amount" });
  }

  const now = new Date();
  const trade = {
    _id: uuidv4(),
    currency,
    type,
    status: "PENDING",
    duration: Number(duration),
    tradeAmount: stake,
    takeProfit: takeProfit || null,
    stopLoss: stopLoss || null,
    profit: null,
    entryPrice: null,
    exitPrice: null,
    date: now,
    startTime: now,
  };

  try {
    // Checks the balance and deducts the stake in one atomic step
    const result = await UsersDatabase.updateOne(
      { _id, $expr: { $gte: [toNumber("$balance"), stake] } },
      [
        {
          $set: {
            balance: { $subtract: [toNumber("$balance"), stake] },
            planHistory: {
              $concatArrays: [{ $ifNull: ["$planHistory", []] }, [{ $literal: trade }]],
            },
          },
        },
      ]
    );

    if (result.modifiedCount === 0) {
      return res.status(400).json({ success: false, message: "User not found or insufficient balance" });
    }

    res.status(200).json({ success: true, message: "Trade initiated successfully", trade });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// 📌 Close a trade (admin). Body: { "profit": 50 } for a win, { "profit": 0 } for a loss
router.post("/:_id/trades/:tradeId/close", requireAdmin, async (req, res) => {
  const { _id, tradeId } = req.params;
  const gain = Number(req.body.profit);

  if (req.body.profit === undefined || !Number.isFinite(gain) || gain < 0) {
    return res.status(400).json({ success: false, message: "profit must be 0 or more" });
  }

  try {
    const user = await UsersDatabase.findOne(
      { _id },
      { planHistory: { $elemMatch: { _id: tradeId } } }
    ).lean();
    const trade = user?.planHistory?.[0];

    if (!trade) {
      return res.status(404).json({ success: false, message: "Trade not found" });
    }

    const won = gain > 0;
    const stake = Number(trade.tradeAmount);
    const closed = {
      status: won ? "WON" : "LOST",
      profit: won ? gain : -stake,
      closedAt: new Date(),
    };

    const result = await UsersDatabase.updateOne(
      // Only a PENDING trade can be closed, so it cannot be paid twice
      { _id, planHistory: { $elemMatch: { _id: tradeId, status: "PENDING" } } },
      [
        {
          $set: {
            ...(won && {
              balance: { $add: [toNumber("$balance"), stake + gain] },
              profit: { $add: [toNumber("$profit"), gain] },
            }),
            planHistory: {
              $map: {
                input: "$planHistory",
                as: "t",
                in: {
                  $cond: [
                    { $eq: ["$$t._id", { $literal: tradeId }] },
                    { $mergeObjects: ["$$t", { $literal: closed }] },
                    "$$t",
                  ],
                },
              },
            },
          },
        },
      ]
    );

    if (result.modifiedCount === 0) {
      return res.status(409).json({ success: false, message: "Trade already closed" });
    }

    res.status(200).json({ success: true, trade: { ...trade, ...closed } });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

module.exports = router;