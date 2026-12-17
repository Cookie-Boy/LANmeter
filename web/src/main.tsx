import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Route, Routes } from 'react-router-dom';
import { Alert, AppBar, Box, Chip, Container, CssBaseline, Paper, Stack, ThemeProvider, Toolbar, Typography, createTheme } from '@mui/material';

const theme = createTheme({
  palette: { primary: { main: '#173b56' }, background: { default: '#f3f6f8' } },
  typography: { fontFamily: 'system-ui, sans-serif' },
  shape: { borderRadius: 12 },
});

function FoundationPage() {
  return (
    <>
      <AppBar position="static" elevation={0}>
        <Toolbar><Typography variant="h6" component="div">LANmeter</Typography></Toolbar>
      </AppBar>
      <Container maxWidth="md">
        <Box component="main" sx={{ py: { xs: 4, md: 8 } }}>
          <Stack spacing={3}>
            <Box>
              <Chip label="Этап 1 · Основа проекта" size="small" sx={{ mb: 2 }} />
              <Typography variant="h3" component="h1" gutterBottom>Ресурсы локальной сети</Typography>
              <Typography color="text.secondary">Наблюдение за загрузкой CPU, доступной памятью и дисковым пространством узлов Windows и Linux.</Typography>
            </Box>
            <Alert severity="info">Каркас приложения готов. Подключение узлов и получение измерений появятся на следующих этапах.</Alert>
            <Paper variant="outlined" sx={{ p: 3 }}>
              <Typography variant="h6" component="h2" gutterBottom>Данные ещё не поступают</Typography>
              <Typography color="text.secondary">Здесь будут список узлов, свежесть телеметрии и история измерений.</Typography>
            </Paper>
          </Stack>
        </Box>
      </Container>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <HashRouter><Routes><Route path="*" element={<FoundationPage />} /></Routes></HashRouter>
    </ThemeProvider>
  </StrictMode>,
);
