package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"

	"github.com/Cookie-Boy/LANmeter/collector/internal/config"
	"github.com/shirou/gopsutil/v4/host"
)

func run(args []string, out io.Writer) error {
	flags := flag.NewFlagSet("collector", flag.ContinueOnError)
	flags.SetOutput(out)
	server := flags.String("server", "", "адрес сервера, например http://192.168.1.10:8080")
	interval := flags.Duration("interval", 10*time.Second, "интервал будущей отправки (от 5s до 5m)")
	stateFile := flags.String("state-file", "", "файл UUID; по умолчанию <UserConfigDir>/LANmeter/node-id")
	checkHost := flags.Bool("check-host", false, "проверить чтение сведений об ОС через gopsutil и завершиться")
	version := flags.Bool("version", false, "показать версию")
	flags.Usage = func() {
		fmt.Fprintln(out, "LANmeter collector 0.1.0 — каркас сборщика метрик.\nСбор и отправка измерений будут реализованы на этапе 2.\nИспользование: collector --server http://<сервер>:8080 [параметры]")
		flags.PrintDefaults()
	}
	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return err
	}
	if flags.NArg() != 0 {
		return fmt.Errorf("неожиданные аргументы: %v", flags.Args())
	}
	if *version {
		_, err := fmt.Fprintln(out, "LANmeter collector 0.1.0 (foundation)")
		return err
	}
	if *checkHost {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		platform, family, version, err := host.PlatformInformationWithContext(ctx)
		if err != nil {
			return fmt.Errorf("сведения об ОС: %w", err)
		}
		_, err = fmt.Fprintf(out, "gopsutil: platform=%s family=%s version=%s\n", platform, family, version)
		return err
	}
	if err := config.Validate(*server, *interval); err != nil {
		return err
	}
	if *stateFile == "" {
		dir, err := os.UserConfigDir()
		if err != nil {
			return fmt.Errorf("задайте --state-file: %w", err)
		}
		*stateFile = filepath.Join(dir, "LANmeter", "node-id")
	}
	_, err := fmt.Fprintf(out, "Каркас LANmeter: server=%s interval=%s state-file=%s\nСбор и отправка пока не реализованы; файл UUID не создаётся.\n", *server, *interval, *stateFile)
	return err
}

func main() {
	if err := run(os.Args[1:], os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "collector:", err)
		os.Exit(1)
	}
}
