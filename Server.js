const express = require("express");
const cors = require("cors");

const app = express();
app.use(cors());
app.use(express.json());

app.get("/pokemon/:name", async (req, res) => {
  try {
    let name = req.params.name.toLowerCase();
    let response = await fetch(`https://pokeapi.co/api/v2/pokemon/${name}`);

    if (!response.ok) {
      return res.status(404).json({ message: "Pokémon not found" });
    }

    let data = await response.json();

    res.json({
      id: data.id,
      name: data.name,
      sprite: data.sprites.other["official-artwork"].front_default || data.sprites.front_default,
      types: data.types.map((t) => t.type.name),
      height: data.height,
      weight: data.weight,
      hp: data.stats.find((s) => s.stat.name === "hp")?.base_stat,
      attack: data.stats.find((s) => s.stat.name === "attack")?.base_stat
    });
  } catch (err) {
    res.status(500).json({ message: "Server error" });
  }
});

app.listen(3000, () => {
  console.log("Pokédex Server is Alive on port 3000");
});