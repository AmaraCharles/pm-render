const express = require('express');
const router = express.Router();
const UsersDatabase = require("../../models/User");
const { requireAdmin } = require("../../middleware/auth");

const mongoose = require('mongoose');
const { v4: uuidv4 } = require("uuid");

// Define the Trader schema
const TraderSchema = new mongoose.Schema({
   name:String,
    level:String,
     photo:String,
    rating:String,
    trades:Array,
    numberOfTrades:String,
    commission:String,
    pnl:String,
    profileId:String,
    accountLevel:String,
    type:String,
    history:Array,
    followers:String,
    watchers:String,
    profitableTrade:String,
    // Simulated trades posted by an admin. Shown to connected users.
    simTrades:{ type:Array, default:[] }
});

// Create the Trader model
const Trader = mongoose.model('Trader', TraderSchema);

// Register new trader
router.post("/register", async (req, res) => {
  const {
    name,
    level,
    rating,
    photo,
    commission,
    pnl,
    profileId,
    accountLevel,
    type,
      followers,
      watchers,
      profitableTrade,
      numberOfTrades,
  } = req.body;

  try {
    // 🔹 Check if trader with same profileId exists
    const existingTrader = await Trader.findOne({ profileId });

    if (existingTrader) {
      return res.status(400).json({
        success: false,
        message: "Profile ID is already registered",
      });
    }

    // 🔹 Construct new trader record
    const newTrader = {
      name,
      level,
      rating,
      photo,
      trades:[],
      numberOfTrades: numberOfTrades || "0",
      commission,
      pnl,
      profileId,
      accountLevel,
      type,
      history: [],
      followers: followers || 0,
      watchers: watchers || 0,
      profitableTrade: profitableTrade || 0,
    };

    // 🔹 Save to DB
    const createdTrader = await Trader.create(newTrader);

    // 🔹 Optional: unique token (if needed later for sessions)
    // const token = uuidv4();

    return res.status(200).json({
      success: true,
      code: "OK",
      message: "Trader registered successfully",
      data: createdTrader,
    });
  } catch (error) {
    console.error("❌ Error creating trader:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
});


// Login route (by trader ID)
router.post("/login", async (req, res) => {
  const { id } = req.body;

  try {
    const user = await Trader.findOne({ id });

    if (user) {
      return res.status(200).json({ code: "Ok", data: user });
    } else {
      return res.status(404).json({ code: "no user found" });
    }
  } catch (error) {
    console.error("Login Error:", error);
    return res.status(500).json({ code: "Internal Server Error" });
  }
});

// Get all traders
router.get("/fetch-trader", async (req, res) => {
  try {
    const traders = await Trader.find().select("-simTrades");
    res.status(200).json(traders);
  } catch (error) {
    console.error("Error fetching traders:", error);
    res.status(500).send("Internal Server Error");
  }
});

// Get single trader by MongoDB _id
router.get("/fetch-trader/:id", async (req, res) => {
  const { id } = req.params;

  try {
    const trader = await Trader.findById(id).select("-simTrades");

    if (!trader) {
      return res.status(404).json({ message: "Trader not found" });
    }

    res.status(200).json({ code: "Ok", data: trader });
  } catch (error) {
    console.error("Error:", error);
    res.status(500).json({ message: "Internal server error" });
  }
});

// Update trader profile by _id
router.put("/:_id/profile/update", async (req, res) => {
  const { _id } = req.params;

  try {
    const user = await Trader.findById(_id);

    if (!user) {
      return res.status(404).json({ message: "Trader not found" });
    }

    // Simulated trades only change through the admin routes below.
    const updates = Object.fromEntries(
      Object.entries(req.body).filter(([key]) => !key.startsWith("$") && key.split(".")[0] !== "simTrades")
    );
    await Trader.findByIdAndUpdate(_id, updates);

    return res.status(200).json({
      message: "Update was successful",
    });
  } catch (error) {
    console.error("Update error:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
});


//update signals history
router.put("/:_id/signals", async (req, res) => {
  const { _id } = req.params;

  try {
    const user = await Trader.findById(_id);

    if (!user) {
      return res.status(404).json({ message: "Trader not found" });
    }

    // Push new history data from request body to the user's history array
    user.history.push(req.body);

    // Save the updated user
    await user.save();

    return res.status(200).json({
      message: "Update was successful",
    });
  } catch (error) {
    console.error("Update error:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
});


// ==================== SIMULATED TRADES ====================
// A connection is an entry in user.copyTradingActive. It lasts `duration` days
// from startDate. Entries made before traderId existed are matched by name.
const DAY_MS = 24 * 60 * 60 * 1000;

function connectionWindow(connection) {
  const start = new Date(connection.startDate).getTime();
  return { start, end: start + (Number(connection.duration) || 0) * DAY_MS };
}

function isConnectedTo(connection, trader) {
  return connection.traderId
    ? String(connection.traderId) === String(trader._id)
    : connection.trader === trader.name;
}

// ADMIN: a trader's simulated trades and the users connected right now
router.get("/:_id/sim-trades", requireAdmin, async (req, res) => {
  const { _id } = req.params;
  if (!mongoose.isValidObjectId(_id)) return res.status(400).json({ message: "Invalid trader id" });

  try {
    const trader = await Trader.findById(_id).lean();
    if (!trader) return res.status(404).json({ message: "Trader not found" });

    const users = await UsersDatabase.find({
      $or: [
        { "copyTradingActive.traderId": String(trader._id) },
        { "copyTradingActive.trader": trader.name },
      ],
    }).select("firstName lastName email copyTradingActive").lean();

    const now = Date.now();
    const followers = users
      .filter((u) => (u.copyTradingActive || []).some((c) => {
        const { start, end } = connectionWindow(c);
        return isConnectedTo(c, trader) && start <= now && now < end;
      }))
      .map((u) => ({ _id: u._id, name: `${u.firstName} ${u.lastName}`, email: u.email }));

    return res.status(200).json({ trader: trader.name, trades: trader.simTrades || [], followers });
  } catch (error) {
    console.error("Error reading simulated trades:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
});

// ADMIN: open a simulated trade
router.post("/:_id/sim-trades", requireAdmin, async (req, res) => {
  const { _id } = req.params;
  if (!mongoose.isValidObjectId(_id)) return res.status(400).json({ message: "Invalid trader id" });

  const asset = String(req.body.asset || "").trim();
  const direction = req.body.direction;
  const amount = Number(req.body.amount);
  const entryPrice = Number(req.body.entryPrice);
  const leverage = Number(req.body.leverage || 1);

  if (!asset || asset.length > 40) return res.status(400).json({ message: "Asset is required (max 40 characters)" });
  if (!["BUY", "SELL"].includes(direction)) return res.status(400).json({ message: "Direction must be BUY or SELL" });
  if (![amount, entryPrice, leverage].every((n) => Number.isFinite(n) && n > 0)) {
    return res.status(400).json({ message: "Amount, entry price and leverage must be positive numbers" });
  }

  const trade = {
    _id: uuidv4(),
    simulated: true,
    asset,
    direction,
    amount,
    leverage,
    entryPrice,
    exitPrice: null,
    profit: null,
    status: "OPEN",
    openedAt: new Date(),
    closedAt: null,
  };

  try {
    const result = await Trader.updateOne({ _id }, { $push: { simTrades: trade } });
    if (!result.matchedCount) return res.status(404).json({ message: "Trader not found" });
    return res.status(201).json({ success: true, data: trade });
  } catch (error) {
    console.error("Error opening simulated trade:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
});

// ADMIN: close a simulated trade. Profit or loss is worked out from the
// entry and exit prices; a loss is limited to the trade amount.
router.put("/:_id/sim-trades/:tradeId/close", requireAdmin, async (req, res) => {
  const { _id, tradeId } = req.params;
  if (!mongoose.isValidObjectId(_id)) return res.status(400).json({ message: "Invalid trader id" });

  const exitPrice = Number(req.body.exitPrice);
  if (!Number.isFinite(exitPrice) || exitPrice <= 0) {
    return res.status(400).json({ message: "Exit price must be a positive number" });
  }

  try {
    const trader = await Trader.findById(_id).lean();
    const trade = trader && (trader.simTrades || []).find((t) => t._id === tradeId);
    if (!trade) return res.status(404).json({ message: "Trade not found" });

    const move = (exitPrice - trade.entryPrice) / trade.entryPrice;
    const raw = trade.amount * trade.leverage * move * (trade.direction === "BUY" ? 1 : -1);
    const profit = Math.round(Math.max(raw, -trade.amount) * 100) / 100;

    const result = await Trader.updateOne(
      { _id, simTrades: { $elemMatch: { _id: tradeId, status: "OPEN" } } },
      {
        $set: {
          "simTrades.$.status": "CLOSED",
          "simTrades.$.exitPrice": exitPrice,
          "simTrades.$.profit": profit,
          "simTrades.$.closedAt": new Date(),
        },
      }
    );
    if (!result.matchedCount) return res.status(409).json({ message: "Trade is already closed" });
    return res.status(200).json({ success: true, profit });
  } catch (error) {
    console.error("Error closing simulated trade:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
});

// Trades a user can see: those their traders opened while they were connected
router.get("/followed-trades/:userId", async (req, res) => {
  const { userId } = req.params;
  if (!mongoose.isValidObjectId(userId)) return res.status(400).json({ message: "Invalid user id" });

  try {
    const user = await UsersDatabase.findById(userId).select("copyTradingActive").lean();
    if (!user) return res.status(404).json({ message: "User not found" });

    const connections = user.copyTradingActive || [];
    const ids = connections.map((c) => c.traderId).filter((id) => mongoose.isValidObjectId(id));
    const names = connections.filter((c) => !c.traderId).map((c) => c.trader).filter(Boolean);
    const traders = await Trader.find({ $or: [{ _id: { $in: ids } }, { name: { $in: names } }] })
      .select("name simTrades")
      .lean();

    const trades = [];
    for (const trader of traders) {
      const windows = connections.filter((c) => isConnectedTo(c, trader)).map(connectionWindow);
      for (const trade of trader.simTrades || []) {
        const opened = new Date(trade.openedAt).getTime();
        if (windows.some((w) => opened >= w.start && opened < w.end)) {
          trades.push({ ...trade, traderName: trader.name });
        }
      }
    }
    trades.sort((a, b) => new Date(b.openedAt) - new Date(a.openedAt));

    return res.status(200).json({ success: true, simulated: true, data: trades });
  } catch (error) {
    console.error("Error reading followed trades:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
});


module.exports = router;
